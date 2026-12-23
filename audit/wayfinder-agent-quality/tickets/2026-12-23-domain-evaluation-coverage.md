---
title: "إنشاء تغطية تقييم موثقة لكل مجال ووكيل"
labels:
  - wayfinder:task
status: open
assignee: domain-eval-agent
parent: "تدقيق منطق واتساق وجودة كل وكلاء المنصة"
blocked_by: []
---

## Scope

Resolve the evidence gap in `domain-accuracy-and-abstention.md` by auditing every actual agent surface and its current test/eval inputs. Add representative, versioned cases with explicit expected behavior and source/rationale where factual claims are involved. Cover Arabic/Egypt context, unsupported/ambiguous input, refusal/partial results, and adversarial cases.

## Evidence ledger (2026-12-23)

Added [`eval/agent-quality/domain-case-ledger.v1.json`](../../../eval/agent-quality/domain-case-ledger.v1.json), version `2026-12-23.1`, SHA-256 `E772074068B54A311547A28D6552CE8BA3C12927F656C4388B33A0940AFC4949`. It has 11 stable, provenance-linked cases for the core validation pipeline, assistant, all eight specialist routes/tools, and optional HERMAS; plus explicit exclusions for the separate deterministic OR service and disconnected skill/Pack routing surfaces. Each case declares locale, domain, risk, expected behavior, evidence basis, and whether it is fixture replay, deterministic contract, or route-contract-only evidence. These are evidence inventory cases, not live model-quality labels.

The repository evidence establishes only the narrow behaviors stated in those cases. In particular, English examples or arithmetic parser assertions do not establish Arabic/English semantic parity; route contracts do not establish factual accuracy; saved model outputs do not establish current provider behavior. The deterministic validator below verifies ledger structure and provenance only; it does not replay model outputs or report quality metrics.

## Exact unresolved label inputs

- **HR:** qualified HR reviewers must label rubric correctness and scoring fairness on representative role/candidate responses, including protected-class probes and Egyptian Arabic/English variants. Route tests only support heuristic disclosure, human-review requirement, and question-form contract labels.
- **Tax relief:** a qualified Egyptian tax reviewer must supply authoritative rule and eligibility labels by taxpayer profile, jurisdiction (Egypt default), fiscal/tax period, effective date, and source. Existing tests establish conservative estimate/abstention behavior only and must not be treated as legal validation.
- **Real estate:** locally verified Egyptian comparable transactions/listings with source, observation/effective time, area/unit, property characteristics, and currency, plus reviewer-approved valuation method/output tolerances. The endpoint currently labels comparable search as `pipeline_required`; it provides no factual comparison outputs to score.
- **Media 360:** sourced, dated mention examples with expert labels for duplicate identity, sentiment ambiguity, stale/missing source, and trend support; current route tests cover job ownership and persistence only.
- **Landing page and social media:** startup-owner-approved claim/evidence pairs, brand constraints, consent requirements, and native Egyptian Arabic locale/dialect reviewers for semantic and RTL parity. Current tests cover selected request/response contracts, not factuality, persuasion quality, or rendered accessibility.
- **Assistant and core validation:** fresh human-labeled groundedness/verdict/routing examples across Egyptian Arabic, English, mixed input, unsupported evidence, and prompt injection are needed before accuracy/calibration rates can be reported. Saved fixtures and the eight core replay cases are not representative live labels.
- **All surfaces:** risk-specific threshold and minimum-sample rationales must be approved against the above labeled sets before numeric quality or abstention gates can be set. Latency and provider cost are tracked separately by `2026-12-23-evaluation-harness-operations.md`; they are not inferred from deterministic replay.

## Deterministic verification

- JSON parse, 11 stable unique IDs, and non-empty provenance check: `node -e "const fs=require('fs'); const p='eval/agent-quality/domain-case-ledger.v1.json'; const d=JSON.parse(fs.readFileSync(p,'utf8')); console.log(JSON.stringify({version:d.version,cases:d.cases.length,excluded:d.excluded_surfaces.length,idsUnique:new Set(d.cases.map(c=>c.id)).size===d.cases.length,allHaveProvenance:d.cases.every(c=>c.provenance.length)}))"` — passed (`2026-12-23.1`, 11, 2, `true`, `true`).
- Ledger hash: `Get-FileHash 'eval/agent-quality/domain-case-ledger.v1.json' -Algorithm SHA256` — passed with the SHA-256 recorded above.
- Focused source regression command: `npx vitest run src/app/api/__tests__/hr-route.test.ts src/app/api/__tests__/landing-page-route.test.ts src/app/api/__tests__/media-360-route.test.ts src/app/api/__tests__/real-estate-route.test.ts src/app/api/__tests__/social-media-route.test.ts src/app/api/__tests__/workflow-route.test.ts src/app/api/__tests__/hermas-route-wiring.test.ts src/lib/__tests__/decision-compass-monte-carlo.test.ts src/lib/__tests__/tax-relief.test.ts src/lib/__tests__/hermas-supervisor.test.ts src/lib/__tests__/hermas-orchestrator.property.test.ts src/lib/__tests__/hermas-checkpoint.test.ts` (working directory `apps/web`) — passed, 12 files / 76 tests. These tests are deterministic source regressions, not live model-quality measurements.
- Validator regression command: `node --test eval/agent-quality/validate-domain-ledger.test.mjs` — passed, 5/5. It checks valid current provenance, duplicate IDs/missing expected behavior, missing and escaped provenance, explicit exclusion requirements, Egypt default/coverage enums, and report metadata.
- Reproducible validation report command: `node eval/agent-quality/validate-domain-ledger.mjs --at 2026-12-23T12:00:00.000Z` — passed: 11 cases, 2 explicit exclusions, 0 errors. The generated artifact is [`eval/agent-quality/reports/domain-ledger-2026-12-23.1-e772074068b5-20261223-120000000Z.json`](../../../eval/agent-quality/reports/domain-ledger-2026-12-23.1-e772074068b5-20261223-120000000Z.json) with case-set SHA-256 `e772074068b54a311547a28d6552ce8ba3c12927f656c4388b33a0940afc4949`. It records commit and dirty working-tree state, `provider/model: not-invoked`, and `quality_metrics: null`. Timestamped paths preserve prior run artifacts.

## Constraints

- Do not invent labels, quality percentages, or legal/tax rules.
- Do not call paid model APIs or write production data.
- If a case requires expert or user labels that cannot be established from authoritative evidence, preserve the gap as open and specify the exact label needed.
- Do not change production behavior outside a confirmed defect.

## Acceptance

- Case set has stable IDs, version/hash, provenance, locale, domain, expected outcome and risk class.
- Every evaluated surface is either covered or explicitly excluded with evidence.
- Runner produces a reproducible report; no metric is reported without a valid denominator.
- Update this ticket and the parent open gate with actual commands and results.

## Status

**Open only for external domain labels and threshold rationale.** The ledger validator/replay-report command now checks manifest schema, unique IDs, expected-behavior fields, repository provenance, explicit exclusions, Egypt default, and transparent non-measurement metadata. The report is reproducible for the same ledger, source tree, and `--at` value. Expert/user labels listed above are still required before domain-quality/abstention evaluation and risk-specific thresholds can be established; deterministic contract tests cannot supply them. The ledger passes mechanical validation but the empirical-quality gate remains open.
