---
title: "تدقيق عقود الواجهات المتخصصة وإغلاق عيوبها المثبتة"
labels:
  - wayfinder:task
status: closed
assignee: specialist-contract-agent
parent: "تدقيق منطق واتساق وجودة كل وكلاء المنصة"
blocked_by: []
---

## Scope

Review the eight specialized API surfaces (`decision-compass`, `hr`, `landing-page`, `media-360`, `real-estate`, `social-media`, `tax-relief`, `workflow`) against request/response schemas, auth and tenant boundaries, feature entitlements, input limits, error/partial contracts, and existing route tests. Run focused tests and fix confirmed bugs only.

## Constraints

- Treat Egypt as the default market; do not import another jurisdiction implicitly.
- Do not invoke paid providers or create production data.
- Preserve HERMAS optional behavior and human review in HR.
- Do not claim empirical model accuracy from contract tests.

## Acceptance

- Every route has a verified contract/security/edge-case result or a precise gap.
- Add regressions for each fixed defect; run focused suites and typecheck/lint for touched scope.
- Record commands and outcomes here; leave unsupported capabilities honestly partial.

## Review result — 2026-12-23

Reviewed all eight route handlers and their scoped route tests. No additional reproducible authorization, tenant-isolation, entitlement, schema, or partial-result defect was confirmed in this pass.

- `decision-compass` and `tax-relief` authenticate first, resolve the caller's effective workspace, fail closed when entitlement is disabled or unavailable, and validate action payloads before tool execution. Added route regressions for unauthenticated access, disabled entitlement, and malformed payloads.
- `hr` and `social-media` authorize the requested workspace/startup before reading or persisting startup context; their entitlement checks fail closed. HR retains its human review requirement. Social crisis handling suppresses automatic replies and requires founder review.
- `landing-page` and `workflow` bind startup operations to the authorized workspace. Landing-page publishing and persistence stay scoped to that workspace/startup.
- `media-360` validates action payloads and rejects monitoring jobs for a workspace other than the caller's active workspace. Monitoring without the configured data pipeline remains explicitly `pipeline_required`.
- `real-estate` validates valuation input and leaves comparable-search work explicitly `pipeline_required`; this is an unsupported integration, not a successful data result.
- Tool schemas inspected include bounds on key arrays, numeric inputs, document text, and Monte Carlo iteration count. Tax jurisdiction is explicit in tax calculations; document parsing defaults currency to EGP. Tax responses carry an Egyptian-tax disclaimer. Contract tests do not establish legal or model accuracy.

Commands and outcomes:

- `npx vitest run src/app/api/__tests__/decision-compass-route.test.ts src/app/api/__tests__/tax-relief-route.test.ts src/app/api/__tests__/hr-route.test.ts src/app/api/__tests__/landing-page-route.test.ts src/app/api/__tests__/media-360-route.test.ts src/app/api/__tests__/real-estate-route.test.ts src/app/api/__tests__/social-media-route.test.ts src/app/api/__tests__/workflow-route.test.ts` — 8 files, 34 tests passed.
- `npx tsc --noEmit` — passed.
- `npx eslint` on the eight scoped route handlers — passed.

Route test files are excluded by the repository ESLint ignore configuration; Vitest and TypeScript checked the two added test files.
