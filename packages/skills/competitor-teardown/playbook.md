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
- Missing dimension → the literal string `INSUFFICIENT_EVIDENCE` (meaning
  “insufficient evidence”). Never guess a price, round, or investor.
- Cap the teardown at 8 competitors (synthesis trace already slices at 8).
