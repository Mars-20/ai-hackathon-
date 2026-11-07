# Clarification Phase — Implementation Plan (READY FOR REVIEW)

**Authority:** `docs/superpowers/specs/2026-10-22-clarification-phase-design.md` (v1) is binding.
Where this plan and the spec disagree, **the spec wins** unless the Rulings section says otherwise with justification.
**Impl order:** 1 → 2 → 3 → 4 → 5 → 6. No task starts until the previous task's Reviewer approves.
**TDD:** every task opens with a failing test (red), implements, then shows green.

## Global constraints (all tasks)

- Zero `any`, `parseJsonSafely` for all JSON parsing, RLS `(select auth.uid())`, ledgers service-role only.
- No live Supabase/Vercel verification (no creds). `npm.cmd` + `workdir` (no `cd`).
- Verify steps run from `apps/web/`: `npm run typecheck`, target suite via `npm run test:ci -- <suite>`, `npm run lint` (repo lint is green at start; every task must keep it green — no new violations).
- Output language: Arabic for all user-facing clarification text (en/ar parity for any message-file keys).
- No commits unless explicitly requested.

## Review Focus (corrected pins — each has a named test)

1. **Clarification cap:** `generateClarificationQuestions` returns ≤5 questions for any input; >5 input signals are collapsed to 5.
   Test (Task 2): seed a 9-field-ambiguous idea, call `generateClarificationQuestions`, assert `questions.length <= 5`.
2. **Early pause:** route emits `clarification_needed` SSE event and returns (stream ends) when clarification is needed and no `clarification_answers` are in the body.
   Test (Task 3): POST `/api/agent` with vague idea + no answers → expect SSE `clarification_needed` with `questions` array, stream closes, no further phases.
3. **Answer merge:** `clarification_answers` in body are merged into the idea before intake; the merged text flows through the normal pipeline.
   Test (Task 3): POST with vague idea + 3 answers → intake receives merged idea (assert trace payload contains answer text).
4. **Continuity storage:** Q&A pairs are stored in `continuity_memory` (workspaceMemory.store) with `tags: ["clarification"]`; storage failure is fail-soft (run continues).
   Test (Task 4): mock the Supabase client, assert `from("continuity_memory").insert` called with clarification-tagged content; assert storage-throw does not break the run.
5. **Router flag:** `out_of_scope` intent OR `shouldHaltForClarification` ambiguity >= 0.6 triggers clarification.
   Test (Task 1): seed idea missing ICP+geo+pricing → ambiguity_score 0.99 → clarification needed.

## File structure (final)

- `docs/superpowers/plans/2026-10-22-clarification-phase.md` (THIS FILE — plan)
- `docs/superpowers/specs/2026-10-22-clarification-phase-design.md` (v1 — binding spec)
- `apps/web/src/lib/types.ts` (EDIT — `clarification_answers?: string[]` on `AgentInput`; `"clarification_needed"` on `SessionPhase`)
- `apps/web/src/app/api/agent/route.ts` (EDIT — router `needsClarification` flag, `generateClarificationQuestions` Planner fn, clarification phase gate after routing, Q&A merge + Continuity storage)
- `apps/web/src/lib/assistant/interactive-dialogue.ts` (UNTOUCHED — `detectInputAmbiguities`, `shouldHaltForClarification` reused as-is)
- `apps/web/src/lib/continuity/continuity-server.ts` (UNTOUCHED — `createServerContinuityLayer`, `createSupabaseMemoryStore`, `createGeminiEmbeddingProvider` reused as-is)
- `apps/web/src/lib/hermas/groq-classifier.ts` (UNTOUCHED — router stays; clarification detection lives in route.ts)
- `apps/web/src/lib/__tests__/clarification-phase.test.ts` (NEW — Task 5; pins cap, early-pause, answer-merge, storage fail-soft)

## Suite ownership

| Suite | Owner | Notes |
|---|---|---|
| `clarification-phase` | Task 5 | NEW file — cap, early-pause, answer-merge, storage fail-soft, router flag |

---

## Task 1 — Clarification detection gate in route.ts

**Goal:** After routing (Phase 1), decide if clarification is needed before proceeding to Intake (Phase 2).
**Files:** `apps/web/src/app/api/agent/route.ts` (EDIT).
**Steps:**
1. (RED) `clarification-phase.test.ts` (NEW): vague idea missing ICP/geo/pricing → `detectInputAmbiguities` returns `ambiguity_score >= 0.6` → `shouldHaltForClarification` returns true. Fails (detection not wired into route).
2. In `handleAgentRequest`, after `runRouterClassifier` (route.ts:2930), compute `needsClarification = routerResult.needsClarification || shouldHaltForClarification(detectInputAmbiguities(idea))`.
3. Add `needsClarification: boolean` to `runRouterClassifier` return; extend its Groq system prompt to emit `{"intent": string, "needsClarification": boolean}`.
4. Router intent `out_of_scope` also sets `needsClarification = true`.
**Reviewer:** fresh `general` subagent — verifies `out_of_scope` + ambiguity >= 0.6 both trigger.
**Verify:** `npm run test:ci -- clarification-phase` red + typecheck + lint.

## Task 2 — Planner question generator (≤5 questions, Arabic)

**Goal:** `generateClarificationQuestions` uses the Planner (Gemini) to produce ≤5 targeted clarification questions in Arabic.
**Files:** `apps/web/src/app/api/agent/route.ts` (EDIT).
**Steps:**
1. (RED) Test: call `generateClarificationQuestions` with a vague idea → assert `questions.length <= 5` and all questions are non-empty Arabic strings. Fails (fn doesn't exist).
2. Implement `generateClarificationQuestions(idea, trace, usageAcc, companionCtx)` using `callAIWithFallback` with `PLANNER_MODEL`, JSON schema `{questions: string[]}`, capped at 5 via `.slice(0, 5)`.
3. Question domains (mirroring user confirmation): problem solved, first target user, differentiation, MVP scope, success metric.
4. Fail-soft: on parse/provider error, return `[]` (no questions → no clarification pause, pipeline continues).
**Reviewer:** fresh `general` subagent — asserts cap of 5 on 9 ambiguous fields; asserts Arabic output.
**Verify:** `npm run test:ci -- clarification-phase` green + typecheck + lint.

## Task 3 — Early pause + answer merge SSE flow

**Goal:** Route emits `clarification_needed` and ends stream when needed without answers; merges answers when present.
**Files:** `apps/web/src/app/api/agent/route.ts` (EDIT), `apps/web/src/lib/types.ts` (EDIT).
**Steps:**
1. (RED) Test: POST vague idea, no `clarification_answers` → SSE event `{type:"clarification_needed", questions:[...]}`, stream closes, no `phase:"intake"` event. Fails (route continues to intake today).
2. Add `"clarification_needed"` to `SessionPhase` in types.ts.
3. Add `clarification_answers?: string[]` to `AgentInput` in types.ts.
4. In route: if `needsClarification && !body.clarification_answers` → `await send({type:"clarification_needed", questions, trace:[...trace]})` then `return` (stream ends).
5. If `body.clarification_answers` present: merge into idea: `clarifiedIdea = idea + "\n\nإجابات التوضيح:\n" + answers.join("\n")`; use `clarifiedIdea` for intake; mark trace with clarification merge event.
**Reviewer:** fresh `general` subagent — replays both paths (pause vs merge).
**Verify:** `npm run test:ci -- clarification-phase` green + typecheck + lint.

## Task 4 — Continuity Layer Q&A storage

**Goal:** Clarification Q&A pairs stored in `continuity_memory` for reuse; storage failure is fail-soft.
**Files:** `apps/web/src/app/api/agent/route.ts` (EDIT).
**Steps:**
1. (RED) Test: mock Supabase client, POST with answers → assert `from("continuity_memory").insert` called with `tags` containing `"clarification"`; assert throw from insert does not break stream (done event still emitted). Fails (no storage today).
2. When answers are merged (Task 3 step 5), create `ContinuityLayer` via `createServerContinuityLayer(supabase)` and call `layer.workspaceMemory.store(workspaceId, content, {type:"context", priority:"medium", tags:["clarification"], startupId})`.
3. Wrap storage in try/catch → trace warning only, run continues.
**Reviewer:** fresh `general` subagent — verifies storage fail-soft (throw → done event still emitted).
**Verify:** `npm run test:ci -- clarification-phase` green + typecheck + lint.

## Task 5 — Verification tests (clarification-phase suite)

**Goal:** All pins from Review Focus have passing tests; suite green.
**Files:** `apps/web/src/lib/__tests__/clarification-phase.test.ts` (NEW).
**Steps:**
1. Write tests for pins 1–5 (cap, early-pause, answer-merge, storage fail-soft, router flag).
2. Run suite → green.
**Reviewer:** fresh `general` subagent — re-runs each red-before-green assertion.
**Verify:** `npm run test:ci -- clarification-phase` 100% green + typecheck + lint.

---

## Rulings (spec-vs-plan conflicts, locked)

1. **≤5 hard cap:** `generateClarificationQuestions` always slices to 5; no config bypass.
2. **Arabic only:** clarification questions and SSE `clarification_needed` payload text are Arabic; no English user-facing strings in this feature.
3. **Fail-soft storage:** Continuity Layer write failure never aborts the run (trace warning, continue).
4. **No new deps:** reuses `callAIWithFallback`, `createServerContinuityLayer`, `detectInputAmbiguities`, `shouldHaltForClarification` as-is.
5. **One-shot SSE:** clarification pause ends the stream; client resubmits with `clarification_answers` to resume (no server-side session state for the pause).

## Self-review checklist

- [ ] Each task's red test FAILS on unmodified code (reviewer runs red BEFORE green).
- [ ] `git diff --stat` per task shows ONLY the task's listed files (+ its test files).
- [ ] Zero `any` additions; `parseJsonSafely` for all JSON parsing.
- [ ] `npm run lint` green after every task (no new violations).
- [ ] `npm run typecheck` EXIT 0.
- [ ] en/ar parity for any new message keys (none planned — questions generated in Arabic at runtime).
- [ ] All 5 Review Focus pins have named tests (RF1→T2, RF2→T3, RF3→T3, RF4→T4, RF5→T1).
