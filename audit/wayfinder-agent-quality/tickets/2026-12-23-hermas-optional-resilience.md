---
title: "إثبات مرونة HERMAS الاختياري وسلامة الرجوع للمسار الأساسي"
labels:
  - wayfinder:task
status: closed
assignee: hermas-resilience-agent
parent: "تدقيق منطق واتساق وجودة كل وكلاء المنصة"
blocked_by: []
---

## Scope

Audit runtime wiring, feature gates, disabled/unavailable/timeout/error/no-match/verifier-rejection cases, and fallback from optional HERMAS to the platform pipeline. Verify that no failure is represented as a successful Pack answer and no unverified workspace reaches service-role-backed dispatch.

## Constraints

- HERMAS remains optional; do not make Pack availability a platform requirement.
- No production writes or paid model calls.
- Do not invent a production Pack executor or change product scope to close a test.
- Coordinate source edits only within `apps/web/src/lib/hermas/**` and its focused tests.

## Acceptance

- Focused tests cover disabled, unavailable, timeout, dispatch failure, valid no-match, verifier rejection and usable answer.
- Fallback and response semantics are verified from code and tests.
- Fix confirmed defects and list remaining product boundary separately.

## Resolution

HERMAS remains an optional, explicit `dispatch_mode: "hermas"` seam. The API route resolves or verifies the authenticated user's workspace before dispatch; if HERMAS is disabled, unavailable, throws, times out, or reports `dispatchFailed`, the route continues through the existing platform SSE pipeline. No route path requires HERMAS for ordinary requests.

Fixed a confirmed false-success case: a successful Pack result with empty, whitespace-only, or malformed non-string content previously produced an empty response and was treated as answered. It now produces an explicit failure response with `dispatchFailed: true`, which the supervisor turns into platform fallback. Usable content is trimmed. A verifier rejection stays final, and action-only outcomes with pending approvals remain valid HERMAS outcomes rather than triggering fallback after an approval has been recorded.

Evidence:

- `apps/web/src/lib/__tests__/hermas-orchestrator.property.test.ts`: regressions for empty/whitespace/malformed output, usable answer, and verifier rejection.
- `apps/web/src/lib/__tests__/hermas-supervisor.test.ts`: dispatch-failure, disabled/unavailable gate, no-match, and verifier-rejection cases; added a real supervisor dispatch-timeout fallback case.
- `apps/web/src/lib/__tests__/hermas-resilience.test.ts`: circuit disabled/open behavior and timeout fallback.
- `apps/web/src/app/api/__tests__/hermas-route-wiring.test.ts`: verifies the authenticated route seam returns an HERMAS answer when dispatch succeeds. Route control flow was inspected: unanswered outcomes continue into the platform pipeline.
- Focused command: `npm run test:ci -- --reporter=dot src/lib/__tests__/hermas-orchestrator.property.test.ts src/lib/__tests__/hermas-supervisor.test.ts src/lib/__tests__/hermas-resilience.test.ts src/app/api/__tests__/hermas-route-wiring.test.ts` — **4 files, 55 tests passed**.
- `npm run typecheck` — passed.

Product boundary: `defaultRunPack` intentionally throws `PackRuntimeUnavailableError`; there is no production Pack executor in this scope. This is a graceful fallback condition, not a reason to make HERMAS mandatory or fabricate Pack execution. No production writes or paid model calls were made.
