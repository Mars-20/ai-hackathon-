# SPEC Fixing Plan — суб-агентная разработка (Subagent-Driven Development)

## Objective
Execute the SPEC fixing initiative to close sub-agent shortcomings, DRY violations, budget doc drift, HERMAS dead code, and spec self-attestation gaps. No commits unless explicitly requested by the user.

## Context
- origin/main at `fbad66e`, clean except uncommitted clarification phase work (route.ts, types.ts, clarification-phase.test.ts, 2 spec docs) — NOT to be committed.
- Budget 15→20 already correct in code/SKILL.md/README.md; docs still say "15" in 7 files.
- DRY violations: tool-guard.ts sanitizeForPrompt/escapeHtml duplicate http.ts/escape.ts; schemas.ts/model.ts UUID duplicate.
- No subagent fleet configured; task review gates never executed.
- Spec v5 "zero Critical findings remaining" is self-attested, no adversarial audit.
- HERMAS Pack delegation deferred (SKILL.md §9; orchestrator.ts delegateToPack not wired).
- Clarification phase uncommitted — blocked pending explicit user commit request.

## Global Constraints
- Zero `any` in any new or modified code
- Use `parseJsonSafely` for all JSON parsing
- `npm.cmd` + `workdir` (no `cd`)
- No live Supabase/Vercel verification (no credentials)
- `rg` unavailable → `grep` / `Select-String`
- Output in Arabic; technical identifiers in English
- Maintain en/ar parity
- `tsc --noEmit` zero type errors
- No commits unless explicitly requested

## Tasks

Task 1: Sync budget 15→20 across all docs (7 files)
  - docs/superpowers/specs/tools-gateway-design.md:51
  - docs/superpowers/specs/tools-gateway-design.md (line ref utils.ts:375-379 → utils.ts:386)
  - docs/superpowers/plans/tools-gateway-plan.md:12
  - docs/superpowers/plans/skills-pipeline.md:17
  - docs/superpowers/specs/admin-dashboard-design.md:122
  - docs/superpowers/plans/taalam-polish.md:17
  - docs/superpowers/specs/clarification-phase-design.md:94 (uncommitted doc)

Task 2: Remove KDR duplicate sanitizeForPrompt
  - tool-guard.ts:260 vs http.ts:421 — keep single source in tool-guard.ts, http.ts imports it

Task 3: Remove KDR duplicate escapeHtml
  - tool-guard.ts:279 vs escape.ts:21 — keep single source, other imports it

Task 4: Remove KDR duplicate UUID
  - schemas.ts:16 vs model.ts:25 — model.ts imports schemas.ts UUID, remove local re-declaration

Task 5: Configure subagent fleet + review gates
  - Run delegate-setup to configure lanes for implementer/reviewer tasks
  - Connect task-brief + review-package + task reviewer gates

Task 6: Adversarial audit of spec v5
  - Audit docs/superpowers/specs/2026-10-11-free-capability-expansion-design.md (v4+errata)
  - Produce findings list: Critical/Important/Minor with file:line references
  - Report to controller, not self-attest

Task 7: Fix HERMAS dead code (SKILL.md §9)
  - SKILL.md §9: remove/update "HERMAS loop is DEFERRED" claim
  - orchestrator.ts: wire delegateToPack for multi-pack or remove dead code explicitly

Task 8: Link clarification phase work (BLOCKED)
  - Requires explicit user commit request — do not execute until requested

## Acceptance Criteria
- All doc budget references say "20 calls" not "15"
- No duplicate sanitizeForPrompt, escapeHtml, or UUID definitions
- Subagent fleet configured with review gates
- Adversarial audit findings document produced for spec v5
- HERMAS delegation either wired or explicitly removed as dead code
- tsc --noEmit exit 0 after all code changes
- No commits made unless user explicitly requests
