# 3-Min Taalam.ai Story Script (Task 6, docs only)

> No behavior changes. This doc narrates what T1–T5 built; every claim below
> maps to a shipped file/key. 10-min reference stays `docs/demo-script.md`.
> Fail-safe video slot stays `TODO-human` there — a human pastes the link after
> recording. Spoken fallback line there stays verbatim.

## Demo seed (paste into `/validate` intake)

```text
Taalam.ai — Arabic-first edtech platform for students and teachers in Egypt,
Saudi Arabia and the UAE (MENA edtech) — live product at https://teams.taalam.ai
```

Why this seed: `extractGeoHint` fires on `egypt/saudi/uae/mena/arabic`
(`apps/web/src/lib/regional.ts`) so T3 geo-hinted queries visibly fire; the
`https://teams.taalam.ai` URL rides `extractProductUrls` → ` 🔗 ` suffix on
`one_liner` (≤500 chars, URL never split, `apps/web/src/lib/product-urls.ts`)
so T5 fires end-to-end (startup card chip → research context → memo → report
header via `ProductLinkChip.tsx`; intake trace logs `product_urls`).

## Timed run (3:00)

- **0:00 — Problem.** "Founders fail on validation, not execution. Paste the
  Taalam seed above — note the live product URL survives intake."
- **0:30 — Assumptions.** Risk-ranked assumption map; riskiest assumption on
  top drives the research queries.
- **1:00 — One cited claim.** Grounded market research: every number carries a
  tool-returned http(s) URL or is labeled `insufficient evidence`
  (`prefer MENA/segment URLs` synthesis rule, `route.ts:1269`). Point at one
  TAM-formula line: `{units} × {ACV} = {value}` with source, or the
  `preliminary — pre-research` badge when URLs are absent (`icp.preliminary`,
  `icp.insufficientEvidence` in `messages/en.json`).
- **1:30 — Bias-rejected question.** Show the leading-question validator visibly
  rejecting a planted leading survey question (hard-reject per question,
  `route.ts:1510`; never cut).
- **2:00 — Trace + cost.** Open the trace panel: one `verifier`/`verification`
  check that ran, one per-task cost line under the budget cap. Thesis line: "a
  generic chatbot would have answered; this system refuses."
- **2:20 — Honest Test More + next experiment.** If evidence is thin, verdict is
  `test_more` with the next cheapest experiment — never a false Go. Leads card:
  regional MENA matches or the honest disabled state (`No regional match for
  this run — disabled honestly. See trace.`, `validate.leads.disabledBody`).
  History: `Saved to History ✓` only after `GET /api/history?startup_id=` 200s
  (one retry on slow confirm); anon runs say local-only, never a fake link.
- **2:45 — Differentiation close.** Read the order note below, verbatim if short
  on time.

## Differentiation order note (narrate in this order; no UI changes)

Per spec §7, lead with refusal machinery before market numbers:

1. **Verifier gate** — `runVerifier(plannerSummary, groundedEvidence)` is
   independent of `marketCtx` (geo preference cannot weaken it); it blocks
   `go` on unsupported claims and the trace records it. Never skipped.
2. **Unit-carrying numbers** — bottom-up formula (`calculation_method`,
   `reachable_units`, `acv_estimate`, all optional/fail-soft; `Sized` in
   `lib/types.ts`) rendered as `TAM: {value} ({source}) · {method}`, never a
   bare lump sum; TAM never presented as the relevant market (anchor on SOM).
3. **Cited sources** — MENA/segment URLs preferred; any number without a cited
   URL is dropped or labeled `insufficient evidence`. The model never invents
   URLs.
4. **Secondary vs commitment split** — secondary evidence maxes at `opinion`;
   only ladder rungs (intent → time → contact → commitment) move verdicts;
   compliments are never counted as commitments.
5. **Market last** — formula + `preliminary` badge close the story, not open it.

Fail-soft behaviors as built (stay honest about these): leads disabled (not
faked) on no regional match or provider error (`leads_disabled` +
`tool_result` trace); TAM `preliminary` when ungrounded; history retry notice
when confirm is slow; anon local-only.

## Acceptance checklist (8 tester themes → evidence)

| # | Tester theme | Covered by | Evidence (file/key, all exist) |
|---|---|---|---|
| 1 | Irrelevant global leads shown | T1 regional-or-disabled | `lib/regional.ts`, `validate.leads.disabledBody/disabledTitle` |
| 2 | Fake "Saved ✓" / double-save race | T2 history-confirm | `GET /api/history?startup_id=` (`page.tsx:706,962`), `savedOk`/`historyRetry` |
| 3 | Research ignores MENA/Arabic context | T3 geo-hinted queries | `geoHint`/`geoSuffix` + `prefer MENA` (`route.ts:1155,1269`) |
| 4 | TAM as unexplained lump sum | T4 formula + badge | `calculation_method`, `icp.preliminary`, `icp.insufficientEvidence` |
| 5 | Product URL dropped mid-run | T5 URL preservation | `lib/product-urls.ts`, `ProductLinkChip.tsx`, `product_urls` trace |
| 6 | Differentiation buried after numbers | T6 this doc (order note) | Narrate verifier → units → sources → split → market |
| 7 | No short cut / no fallback plan | T6 this doc + video slot | `docs/demo-script.md:21` TODO-human slot; fallback line verbatim |
| 8 | Trust machinery could be cut for time | P0 never-cut list below | Verifier + validator + evidence-strength intact in code |

## P0 never-cut list (spec §16, plan global constraints)

- Verifier pass never skipped or abbreviated (anti-hallucination core).
- Leading-question validator never cut (hard-reject per question).
- Evidence-strength distinction never cut (secondary max `opinion` vs primary
  commitment ladder).
- If running long, cut instead in order: golden-task count (never below 6) →
  domain coverage (2 domains instead of 3) → dashboard polish.

## Demo-path sanity pass (2026-10-11, Task 6)

- Seed contains `https://teams.taalam.ai` + `Egypt/Saudi/UAE/MENA/Arabic` tokens
  → T5 URL + T3 geo paths fire (same tokens as `regional.test.ts` Arabic test).
- Referenced keys verified present in `messages/en.json` + `ar.json`:
  `disabledBody/disabledTitle`, `historyRetry`/`savedOk`, `preliminary`,
  `insufficientEvidence`.
- Referenced code verified present: `geoHint`, `prefer MENA`,
  `calculation_method`, `extractProductUrls`, `product_urls` trace,
  `/api/history?startup_id=`, `leads_disabled`.
- `docs/demo-script.md` spoken fallback line untouched (verbatim); video slot
  line 21 still `TODO-human`.
