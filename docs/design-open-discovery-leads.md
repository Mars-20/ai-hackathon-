# Design: Open-Discovery MENA Leads Engine (Approach B — approved)

Status: SPEC (all 6 sections user-approved; no implementation yet).
Supersedes: spike findings (Wikidata ✅ / GLEIF ❌ / Overpass ⚠️), 2026-10-12.

## 1. Pipeline overview

```
ICP/audience
  → [1] Parallel free discovery (Wikidata + OSM), shared ~25s budget
  → [2] Relevance gate: deterministic filter + ICP activity match (AI-assisted when needed)
  → [3] Snov enrichment for passing domains only (top-N, capped spend)
  → [4] Merge: discovery results + Apollo/Snov-DB as supplement, domain-keyed dedupe
  → Output: leads satisfying the contact-channel contract, or a reasoned disabled state
```

Governing rules: discovery never spends credits; all spend passes the gate;
any single source failure is recorded in trace and the run continues — never a
total failure from one source; no new tables (transient in-run results only).

## 2. Discovery sources

- **Wikidata (enterprises):** one SPARQL query per run — companies headquarted in
  gate scope countries (ISO codes derived from the audience summary; default
  AE/SA/EG/QA/KW/BH/OM/JO), with official website (P856), country (P17),
  industry (P31/P452). Cap 25 companies, 12s timeout, silent failure + trace.
  No keys, no credits.
- **OpenStreetMap (SMBs):** one Overpass query per target city (derived from ICP:
  Riyadh/Dubai/Cairo…; default 3 largest in-scope cities) — `shop |
  amenity=restaurant|cafe|office` with `website|phone` required. 10s per query,
  one attempt + one mirror retry, then circuit-breaker (skip OSM for the rest of
  the run, record reason). Cap 30 venues per run. City queries run in parallel
  inside the shared 25s envelope (10s is per-query, not additive).
- **Raw result shape:** `{name, country, website?, phone?, linkedin?, source}`.
  Records with zero contact channels are parked aside and never enter the gate.

## 3. Relevance gate (spend guard) — AMENDED: AI assistance permitted

1. **Deterministic filter (no AI):** country in derived scope + ≥1 contact channel
   from discovery. Rejects are dropped permanently — zero cost.
2. **ICP activity match:** audience keywords (target_customer/domain) vs company
   name/industry/category — same family as `isRegionalLead` (tokens + deterministic
   match); **a single batched AI judgment call is permitted when token matching is
   inconclusive** (not one call per company — protects the 90s/$0.50 budget;
   charged against the existing analysis gateway budget, no new allowance).
   Top **N=5 unique domains** pass to enrichment.

Gate output is traced: `gate_passed: n, gate_rejected: m, ai_assisted: bool,
spend_committed: k domains`. Overflow matches (>5) are shown as free leads with
their native channels, unenriched.

## 4. Snov enrichment (where spend happens)

- Passing domains only (≤5): **Domain Search** via the existing `SNOV_API_KEYS`
  pool (same rotation + token cache) — returns emails + names + titles per domain.
  (Exact Domain Search endpoint shape to be confirmed against Snov docs at
  implementation time — see implementation plan.)
- Spend cap: reuse `SNOV_MAX_REVEALS` (default 5) as the per-run total ceiling —
  no new env vars. The ceiling counts enrichment units (domains searched +
  emails revealed) together, since Domain Search and reveals draw from the same
  credit balance. Pool exhaustion → graceful degradation (free-only leads +
  `snov_credits_exhausted` reason), never silent failure.
- Gap filling: Snov email preferred; discovery phone/LinkedIn stays as fallback
  channel — a lead is accepted with any single channel per §5 contract.
- No per-prospect reveals beyond the existing reveal cap; every spend unit is
  traced (`enriched: domain → channels_found, credits_used`).

## 5. Output contract, merge, trace

- **Unified lead:** `{company, country, channels: {email?, linkedin?, phone?}
  (≥1 required or dropped), website?, source: "wikidata"|"osm"|"apollo"|"snov",
  enriched: boolean}` — extends the `ApolloLead` family, no separate type.
- **Merge/dedupe:** key = normalized domain, then name+country; channel priority
  enriched-email ← LinkedIn ← phone; discovering `source` always preserved for
  verifier evidence.
- **Trace (same `skill:lead-finder` channel):** `discovery_result {per-source
  counts, latency}` ← `relevance_gate {passed, rejected, ai_assisted}` ←
  `enrichment_result {domains, channels_found, credits_used}` ← `leads_merged
  {total, deduped}` — every stage auditable in the Decision Memo.
- **Reasoned disabled states:** `no_regional_match` (existing) +
  `snov_credits_exhausted` (free-only results) + `discovery_unavailable` (both
  sources down — rare, falls back to the legacy chain).

## 6. Budgets, limits, safety

- **Time:** parallel discovery ≤25s, enrichment ≤20s, total inside the existing
  90s run budget — any overrunning stage is cancelled and recorded, never fails
  the run.
- **Spend:** one reused ceiling (`SNOV_MAX_REVEALS`, default 5 domains/reveals) —
  zero new env vars, zero new tables.
- **Verifier compatibility:** every lead carries `source` + actual channel —
  unsourced claims rejected as today; spent enrichment appears as spend evidence.
- **Standing guards unchanged:** UNTRUSTED on external text, en+ar i18n, TDD
  (gate + merge tests before implementation), `isRegionalLead` stays the final
  regional arbiter.
- **Rollback:** any failure in the new module = automatic fallback to the legacy
  chain (Apollo←Snov) — the user never sees unexplained degradation.

## Decisions log

- Audience: enterprises + SMBs, equal priority (user Q1 → ج).
- Spend: conditional on ICP-relevance gate before any credit (user Q2).
- Lead contract: ≥1 contact channel (email/LinkedIn/phone) + website if available (user Q3).
- Scope: auto-derived from ICP, no hardcoded country list (user Q4 → system decides).
- Approach: B discovery-first (user-approved); §3 amended to allow batched AI assist.
