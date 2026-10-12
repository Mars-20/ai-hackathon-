# Design: Open-Discovery MENA Leads Engine (Approach B — approved)

Status: SPEC (all 6 sections user-approved; hardened by adversarial audit loop 1 —
23 holes closed; no implementation yet).
Supersedes: spike findings (Wikidata ✅ / GLEIF ❌ / Overpass ⚠️), 2026-10-12.

## 0. Pre-flight scope check (runs before anything else)

- Derive `geoHint` from the audience summary with the existing extractor family.
- `geoHint` empty (global/no-geo ICP) → **skip §§1–4 entirely**, stand down to the
  legacy chain. The engine never answers a geography nobody asked for.
- `scope ∩ MENA == ∅` (e.g. US-only ICP) → skip §§1–4, emit `no_regional_match`
  with **zero spend + zero discovery latency**.
- Only an explicit or implied MENA scope enters the pipeline. Defaults
  (AE/SA/EG + 3 largest in-scope cities) apply **only** when the ICP mentions MENA
  without naming countries.

## 1. Pipeline overview

```
ICP/audience
  → [0] Pre-flight scope check (stand down unless MENA in scope)
  → [1] Parallel free discovery (Wikidata + OSM), shared ~25s budget
  → [2] Relevance gate: gazetteer match → domain hygiene → ICP activity match
        (AI-assisted when needed, fail-closed)
  → [3] Deadline check, then Snov enrichment for passing domains only (capped)
  → [4] Merge: discovery results + Apollo/Snov-DB as supplement, eTLD+1 dedupe
  → Output: leads satisfying the contact-channel contract, or a reasoned disabled state
```

Governing rules: discovery never spends credits; all spend passes the gate **and**
a deadline check; any single source failure is recorded in trace and the run
continues — never a total failure from one source; no new tables (cross-run
memory reuses the existing `trace_events` lookup, §4).

## 2. Discovery sources

- **Query builder (allowlisted, never interpolated):** ISO-3166 country allowlist +
  city gazetteer (canonical name + Arabic normalized forms + transliterations).
  ICP-derived strings are matched against the allowlist; anything unmatched is
  dropped, never concatenated into SPARQL/Overpass QL. A `";{}-injection test
  case is mandatory (TDD).
- **Wikidata (enterprises):** one SPARQL query per run — companies headquartered
  in scope countries, with official website (P856), country (P17), industry
  (P31/P452). Cap 25 companies, 12s `withTimeout` envelope, silent failure +
  trace. No keys, no credits.
- **OpenStreetMap (SMBs):** one Overpass query per target city — `shop |
  amenity=restaurant|cafe|office` with `website|phone` required. 10s per query
  inside the shared 25s envelope (parallel, not additive); `[maxsize:...]` +
  byte cap + hard node cap **before** JSON materialization; mandatory
  `User-Agent: Ai_OS/1.0 (contact)`; one attempt + one mirror retry, then a
  **per-run** circuit-breaker (module-level state is forbidden — serverless
  reuse leak); inter-run politeness via 24h city-result cache. Cap 30 venues.
- **Raw result shape:** `{name, country, website?, phone?, linkedin?, source}`.
  Records with zero contact channels are parked aside and never enter the gate.

## 3. Relevance gate (spend guard) — AMENDED: AI assistance permitted, fail-closed

1. **Geography (gazetteer, not substring list):** ISO-country + city gazetteer with
   NFKC Unicode folding, alef/hamza/ta-marbuta folding, and an
   `egypt=مصر=masr`-style synonym table (tested). Replaces the `MENA_TOKENS`
   substring approach for this gate; `isRegionalLead` stays the final arbiter
   downstream as today.
2. **Domain hygiene (pre-spend, zero credits):** eTLD+1 parse required; blocklist:
   social (`facebook/instagram/linkedin/tiktok/x/whatsapp`), marketplaces
   (`amazon/noon`), shorteners (`bit.ly/tinyurl/goo.gl/linktr.ee`); parked-domain
   and temp-mail-domain reject; MX/A-record presence; website HTTP HEAD liveness;
   phone E.164 + dial-code-vs-country check. Failures are dropped permanently —
   zero cost. (Closes junk-domain spend.)
3. **ICP activity match:** audience keywords vs name/industry/category; requires a
   **non-category discriminator** (cuisine/price/audience token beyond the OSM
   filter) so a generic "restaurants" ICP does not auto-pass every restaurant.
   Token matching inconclusive → **one batched AI judgment call**: input capped
   at top-15 candidates × 200 chars, fixed response schema, 15s timeout,
   ledger-counted against the existing `analysis` family budget (new
   record/assert required — the lead phase has no ledger hook today),
   **AI-timeout → fail-closed (spend 0)**. Never fail-open.
   Top **N=5 unique eTLD+1 domains** pass to enrichment; overflow matches are
   shown as free leads with native channels, unenriched.

Gate output is traced (counts only, §5): `gate_passed: n, gate_rejected: m
(by_reason), ai_assisted: bool, spend_committed: k domains`.

## 4. Snov enrichment (where spend happens)

- **Pricing gate:** Domain Search cost is TBD until confirmed against Snov docs at
  implementation time — **no Domain Search spend happens before the docs confirm
  the cost event**. If Domain Search proves free-like DB search, it is metered
  as attempts; if paid-per-domain, as paid units. Only actually-metered units
  count against the cap (never conflate free ops with paid ceiling).
- **New spend counter** (`OPEN_DISCOVERY_SPEND_CAP`, default = current
  `SNOV_MAX_REVEALS` value; no new env vars): counts paid enrichment units only.
  `SNOV_MAX_REVEALS` semantics (prospects attempted, free search) are left
  untouched.
- **Hit-likelihood ordering:** Wikidata enterprise domains first; **stop-after-
  first-empty** rule (a zero-hit Domain Search pauses further spend this run);
  `channels_found > 0` tracked as a separate success metric — paid empties are
  visible, not silent.
- **Fail-closed rotation:** first 402/credit-error **within a run stops
  enrichment** (no cascade across the remaining trial accounts); rotation resumes
  on the next run; per-account `credits_used` traced. (Prevents one bad gate
  depleting all 4 accounts.)
- **Cross-run ledger (no new tables):** before spending, look up recent
  `trace_events` enrichment records for the same domain; skip re-enrichment
  within N=7 days (configurable constant). Stops retry-button credit death.
- **Deadline check before first spend:** if remaining run budget < 20s → free-only
  results + reason, zero spend. (Closes the spend-then-abort path: cooperative
  timeouts cannot preempt in-flight awaits.)
- Gap filling: Snov email preferred; discovery phone/LinkedIn stays as fallback —
  a lead is accepted with any single channel per §5 contract.

## 5. Output contract, merge, trace

- **Unified lead:** `{company, country, channels: {email?, linkedin?, phone?}
  (≥1 required or dropped), website?, source: "wikidata"|"osm"|"apollo"|"snov",
  enriched: boolean}` — additive optional fields on the `ApolloLead` family.
  Implementation must also extend `LeadsPanel` rendering (phone/website/source
  are invisible otherwise) with paired en+ar labels per the parity test.
- **Merge/dedupe:** key = **eTLD+1** (+ full-host display; `name+country` merge
  only with phone-equality); blocklisted mega-domains can never become keys;
  channels are **unioned, never clobbered** (a low-confidence Snov email never
  overwrites a verified phone — keep both).
- **Trace (same `skill:lead-finder` actor, `tool_result`/`verification`
  event_types only — the `event_type` union is closed; stage names
  (`discovery/gate/enrichment/merged`) are payload keys, never new event_types):**
  counts, latencies, `credits_used`, `ai_assisted`, redacted placeholders.
  **PII rule (BLOCKER-grade): raw `email/phone/linkedin` values NEVER enter
  `trace_events` rows, logs, CSV exports, or admin search — full channels live
  only in the ephemeral SSE `leads` payload + UI render; every persisted/logged
  surface gets `redactPii` (extend the existing chat-only redaction to the trace
  persist path, `TracePanel`, `reports-csv`, admin content index) with a PDPL
  note.**
- **Lead-citation tier:** OSM/Wikidata-sourced contact facts are **`unverified`
  by default, never `grounded`** — verifier input (`plannerSummary +
  groundedEvidence`) is unchanged; the memo may list leads as "unverified
  contacts", never as market facts. (Closes evidence laundering via
  `source_url=https://openstreetmap.org/node/…`.)
- **UNTRUSTED enumeration:** every new external insertion (OSM name/phone/
  website, Wikidata label, gate verdict text) passes through
  `toUntrustedField(redactPii(...))`; Arabic prompt-injection patterns
  (e.g. `تجاهل التعليمات`) are added to the sanitizer alongside the English set.
- **Reasoned disabled states (precedence-ordered, composite allowed):**
  `discovery_unavailable+snov_exhausted` > `snov_credits_exhausted` >
  `discovery_unavailable` > `no_regional_match`; `credits_used` always surfaced.
  The caller must forward `disabledReason` through SSE + `done` (it is dropped
  today) and the UI needs a reason branch with paired en+ar copy — otherwise new
  codes safely collapse to the generic `disabledBody` with no test breakage.
- Auditability: every stage is auditable in **TracePanel/DB + `stats`**, not in
  memo prose (the memo/verifier never consume lead stages — earlier claim
  corrected).

## 6. Budgets, limits, safety

- **Time:** parallel discovery ≤25s, enrichment ≤20s **with `withTimeout`
  envelopes + `AbortSignal` plumbing** (absent in the lead path today — required
  new work, precedent: `exa-search.ts` pattern); total inside the existing 90s
  run budget; overrunning stages are cancelled and recorded, never fail the run;
  enrichment additionally gated by the §4 deadline check.
- **Spend:** `OPEN_DISCOVERY_SPEND_CAP` (default 5 paid units) — zero new env
  vars, zero new tables.
- **Verifier compatibility:** §5 citation tier; spent enrichment appears as spend
  evidence in trace, never as grounded market fact.
- **Standing guards:** UNTRUSTED enumeration (§5), en+ar i18n parity, TDD (gate,
  hygiene, injection, dedupe, and ledger-lookup tests before implementation),
  `isRegionalLead` stays the final regional arbiter.
- **Rollback:** any failure in the new module = automatic fallback to the legacy
  chain (Apollo←Snov); pre-flight skips (§0) cost nothing; the user never sees
  unexplained degradation.

## Decisions log

- Audience: enterprises + SMBs, equal priority (user Q1 → ج).
- Spend: conditional on ICP-relevance gate before any credit (user Q2).
- Lead contract: ≥1 contact channel (email/LinkedIn/phone) + website if available (user Q3).
- Scope: auto-derived from ICP, no hardcoded country list (user Q4 → system decides).
- Approach: B discovery-first (user-approved); §3 amended to allow batched AI assist (fail-closed).
- Audit loop 1 (2026-10-12, parallel consistency + red-team): 23 holes closed —
  pre-flight stand-down (§0); allowlisted query builder; gazetteer + Unicode
  folding; domain hygiene + blocklist; pricing-gated spend counter; hit-ordering
  + empty-stop; fail-closed rotation; trace_events cross-run ledger; deadline
  check; composite reason precedence + forwarding; unverified citation tier;
  UNTRUSTED/Arabic enumeration; PII redaction across trace/CSV/admin; eTLD+1
  union-merge; per-run breaker; memo-auditability correction.
