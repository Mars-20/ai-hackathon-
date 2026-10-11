# Free-Only Capability Expansion — Design Spec

**Date:** 2026-10-11
**Status:** Approved (conversational) — pending spec review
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
- **In scope:** 2 new tools, 6 skill playbooks + prompt integrations, lead
  waterfall hardening, manual research refresh, i18n, TDD tests.
- **Out of scope:** paid APIs; cron/scheduled monitoring (post-hackathon P2 per
  §10); HERMAS loop; any change to Router/Planner/Verifier structure; WhatsApp.

## 3. Non-Negotiables (inherited, unchanged)

1. Verifier never skipped; input stays `plannerSummary + groundedEvidence`
   (new tool results enter as evidence entries — verifier code untouched).
2. All arithmetic through `stats` (financial model included — §7 rule 3).
3. Every factual claim carries a source URL or is labeled
   `insufficient evidence`.
4. Budget: $0.50 / 15 tool calls / 90s per task — new tool calls **count**
   toward the same meter.
5. RLS untouched; no new tables; no migrations.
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
| Existing grounded_search / Apollo / Snov / Exa | existing keys | research, waterfall |

## 5. Wave 1 — Market Data + Competitor Teardown

### 5.1 New tool: `market_data`

```
Input:  { operation: 'indicator' | 'series',
          indicator: string,            // e.g. 'SP.POP.TOTL', 'NY.GDP.MKTP.CD'
          countries: string[],          // ISO2 codes from geoHint/ICP
          years?: { from: number, to: number } }
Output: { values: [{ country, year, value, unit, source_name, source_url }],
          insufficient?: boolean }
```

- Rules: every value MUST carry `source_name` + `source_url` (same contract
  shape as grounded_search results). API failure → `{ values: [], insufficient:
  true }` — never fabricated numbers (fetch_page rule).
- FRED consulted only for US-centric series when `FRED_API_KEY` set; otherwise
  skipped silently (World Bank covers the demo's MENA need).
- Wired in `runMarketResearchSkill`: fetch 1-2 indicator calls for geoHint
  countries **before** synthesis; results appended to `groundedEvidence` as
  `{ claim, url }` entries; synthesis prompt gains one sentence: anchor
  population/GDP denominators on market_data values, cite source_url in
  `calculation_method`.
- Cost: ≤2 tool calls, ~1s; counts against budget meter.

### 5.2 Skill: competitor-teardown-coach

- New `packages/skills/competitor-teardown/playbook.md`: teardown dimensions
  (positioning, pricing signals, funding signals, feature gaps, regional fit),
  each requiring a grounded_search citation or `insufficient evidence`.
- `runMarketResearchSkill` synthesis prompt extended: competitor section with
  the teardown dimensions; funding signals via grounded_search only (no
  Crunchbase — free-only rule).
- Output flows into existing secondary-evidence rendering; new display strings
  → i18n keys en+ar.

## 6. Wave 2 — Demand Signal + Three Methodology Skills

### 6.1 New tool: `demand_signal`

```
Input:  { query: string, geo?: string }        // topic + ISO2 from geoHint
Output: { trend: [{ month, value_norm }], provider: 'google_trends'|'wikipedia',
          source_url, insufficient?: boolean }
```

- Waterfall (fail-soft): Google Trends unofficial endpoint (best-effort,
  ToS-fragile → single attempt, no retry storm) → Wikipedia Pageviews (official)
  → `{ insufficient: true }`. Never fabricates a curve.
- Wired in market-research before synthesis: "demand sanity check" sentence in
  the prompt; result appended to groundedEvidence with source_url.
- In-memory TTL cache (per request scope only — no new table).

### 6.2 Skills (playbook + stage integration)

| Skill | Stage wired into | Adds |
|---|---|---|
| pricing-strategy-coach | decision-memo | `pricing_note` block: competitor price signals + positioning; `preliminary` label when ungrounded |
| customer-interview-coach | experiment-designer (survey path) | interview script block (Mom-Test rules: past-behavior only, no hypotheticals — mirrors leading-question validator) |
| landing-page-smoke-test | experiment-designer | 7-day smoke-test option ranked by cost×evidence + LP copy draft (headline/value prop/CTA) as L1 draft |

(Wave-3 skills: financial-model-coach, mvp-scoper-coach — see §7.2.)

- Every arithmetic output (growth %, CAC/LTV sketches) computed via `stats`.

## 7. Wave 3 — Waterfall Hygiene + Financial Model + MVP Scope + Refresh

### 7.1 Lead waterfall (deterministic, existing providers)

- Order: Apollo → Snov → Exa-organization (all already integrated). First
  provider returning enough fields wins; no new keys.
- Hygiene gate appended: disposable-domain filter (`temp-mail-domains.ts`),
  email syntax check, regional post-filter (reuses `isRegionalLead`).
- Trace: provider + filter outcome per lead (`tool` actor).

### 7.2 Skills

| Skill | Stage | Adds |
|---|---|---|
| financial-model-coach | investor-readiness | simple P&L sketch from TAM/ACV inputs; **all math via stats**; assumptions labeled |
| mvp-scoper-coach | experiment-designer | smallest-testable-MVP definition; never full build first (echoes §4 rule) |

### 7.3 Manual research refresh (monitoring — minimal form)

- No cron (§10 P2). Add a "Refresh research" affordance that re-invokes the
  existing resume/re-run path with the same startup — competitor/funding data
  re-fetched on demand. No new architecture.

## 8. Testing (TDD, RED→GREEN per task)

- `market-data.test.ts`: contract shape, source_url present, fail-soft on API
  error, no-fabrication.
- `demand-signal.test.ts`: waterfall order, insufficient path, cache scope.
- Source-assertion tests for prompt wiring (geo/data/demand sentences present),
  playbook files exist with hard-rule sections.
- Waterfall test: provider order + hygiene filters + regional reuse.
- Related suites + `tsc --noEmit` green per task; i18n key tests for any new
  strings.

## 9. Acceptance Criteria

1. A MENA market query shows at least one World Bank/FRED figure with clickable
   source_url in `calculation_method`.
2. Competitor section lists dimensions; ungrounded items labeled
   `insufficient evidence`.
3. Demand sanity check renders a labeled trend or honest `insufficient`.
4. New skills reachable through their stages; hard rules enforced in prompts.
5. Leads pass hygiene + regional filters with provider/filter trace.
6. Zero paid keys required; budget/verifier/RLS/i18n constraints verified by
   existing guard tests + new task tests.

## 10. Delivery

SDD per wave (fresh implementer + spec/quality review each task), ledgers under
`.superpowers/sdd/2026-10-11-free-capability/`. Wave 1 ships first; Waves 2-3
follow after wave reviews pass. Final whole-branch review before merge.
