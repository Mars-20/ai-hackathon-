---
title: "تدقيق قابلية إعادة تشغيل القياس ومؤشرات التشغيل"
labels:
  - wayfinder:task
status: closed
assignee: eval-harness-agent
parent: "تدقيق منطق واتساق وجودة كل وكلاء المنصة"
blocked_by: []
---

## Scope

Audit `eval/` runners and scorecard implementation for deterministic replay, artifact integrity, metric denominators, locale/domain segmentation, and reproducible latency/cost capture. Make targeted fixes to the harness or docs where the implementation contradicts the accepted hybrid scorecard.

## Constraints

- No paid-provider requests and no production writes.
- Do not use saved fixtures as evidence of current-model accuracy.
- Do not add thresholds without labeled sample-size rationale.
- Avoid editing the domain case-set file owned by the sibling ticket.

## Resolution and evidence

- Fixed citation coverage so a case with zero evidence is `null` rather than
  0%; aggregate coverage now uses cited evidence items / all evidence items.
  The prior 87.5% macro average wrongly counted the evidence-free `gt-005` as
  uncovered. Added numerator and denominator fields to each row and aggregate.
- Added explicit `domain` and `locale` to each result and grouped metrics by
  both. The current validation task/fixture inputs are English-only; Arabic
  text found by the scan is confined to the separate assistant thread fixtures.
- Added metric denominators for planted-claim and leading-question checks.
  Recorded replay remains clearly marked `recorded_fixture_replay`; latency
  and provider cost remain null because no live provider was invoked.
- Preserved the case-set SHA-256 and unique write-once report behavior. The
  report does not claim live accuracy or operational performance.

Commands and results (2026-12-23, local only):

- `node --test eval/harness/meta.test.mjs` — 18 passed, 0 failed.
- `node eval/run-eval.js` — 8 passed, 0 failed, all covered; wrote
  `eval/reports/20261223T115051546Z-2b8d66d9df4d.json`.
- Artifact: 12/12 evidence items cited (coverage 100%); 7 cases had evidence,
  and `gt-005` correctly has null coverage with a 0 denominator. Planted claim
  catch: 1/1; leading-question rejection evidence: 2/2. Eight domain groups;
  one English locale group. Live p50/p95 latency and live provider cost are
  null by design.

No provider calls, production writes, case-set edits, or specialist/HERMAS
source edits were made for this ticket. Remaining work belongs to a separately
authorized live evaluation: capture current-provider latency, token usage,
cost, and accuracy with approved labeled cases; this recorded-replay harness
cannot measure those values.

## Acceptance

- Run the existing harnesses and verify their artifacts and claims.
- Provide commands, output counts, report path, and exact remaining instrumentation gap.
- Add regression coverage for any harness defect found.
