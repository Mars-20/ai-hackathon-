# Clarification Phase — Design Spec v1

Date: 2026-10-22
Status: design v1 — ready for implementation plan
Scope: ≤5-question clarification phase for unclear/novel ideas in the agent pipeline (`POST /api/agent`)
Decision: Clarification pause inserted after Router (Phase 1), before Intake (Phase 2); one-shot SSE stream ends on `clarification_needed`; client resubmits with `clarification_answers` to resume.

## 1. Intent

When a founder submits an idea that is unclear, vague, or novel (e.g. missing ICP, geography, pricing, problem depth, differentiation), the system should ask ≤5 targeted clarification questions in Arabic BEFORE running expensive skills (market research, experiment design, etc.). Answers are merged back into the idea to form clearer specs, and Q&A pairs are stored in the Continuity Layer for reuse across sessions.

Success: founder submits vague idea → receives ≤5 Arabic questions → resubmits with answers → pipeline proceeds with clarified idea → normal validation output.

Non-goal: multi-turn conversation within a single SSE stream (stream ends on `clarification_needed`; client resubmits). No new database tables (reuses `continuity_memory`).

## 2. Architecture

### 2.1 Pipeline insertion point

The agent pipeline in `apps/web/src/app/api/agent/route.ts` (`handleAgentRequest`):

```
Phase 1: Routing (runRouterClassifier, route.ts:2930)
   └─ NEW: clarification gate — needsClarification?
        ├─ yes + no answers → emit clarification_needed, stream ends
        ├─ yes + answers   → merge answers into idea, proceed to Phase 2
        └─ no              → proceed to Phase 2 (Intake)
Phase 2: Intake (runIntakeSkill, route.ts:3001)
Phase 3: Assumption Mapping
Phase 3b: ICP & Market Sizing
Phase 4: Market Research
Phase 5: Experiment Design
Phase 5.5: Lead Finder
Phase 6: Primary Evidence (if uploaded)
Verifier Pass
Phase 7: Decision Memo
Phase 7b: Investor Readiness
Persist
Done
```

### 2.2 Clarification detection

After `runRouterClassifier` returns `{ intent, needsClarification }`:

- `needsClarification === true` (router flags unclear/novel idea), OR
- Router intent === `"out_of_scope"`, OR
- `shouldHaltForClarification(detectInputAmbiguities(idea))` === true (ambiguity_score >= 0.6 from existing `interactive-dialogue.ts`)

→ clarification is needed.

### 2.3 Question generation (Planner)

`generateClarificationQuestions(idea, trace, usageAcc, companionCtx)`:
- Uses `callAIWithFallback` with `PLANNER_MODEL` (Gemini)
- JSON response schema: `{ questions: string[] }`
- System prompt instructs: generate ≤5 targeted Arabic clarification questions covering: problem solved, first target user, differentiation, MVP scope, success metric
- Result capped at 5 via `.slice(0, 5)`
- Fail-soft: on parse/provider error → `[]` (pipeline continues without clarification pause)

### 2.4 SSE wire

New SSE event type: `{ type: "clarification_needed", questions: string[], trace: TraceEvent[] }`

- When clarification needed and body has no `clarification_answers`: send `clarification_needed`, `return` (stream ends, no further phases)
- When body has `clarification_answers`: merge into idea, send `clarification` trace event, proceed to Intake

### 2.5 Answer merge

```typescript
const clarifiedIdea = idea + "\n\nإجابات التوضيح:\n" + answers.map((a, i) => `${i + 1}. ${a}`).join("\n")
```

`clarifiedIdea` replaces `idea` for `runIntakeSkill` and all downstream stages.

### 2.6 Continuity Layer storage

Q&A pairs stored via `ContinuityLayer.workspaceMemory.store(workspaceId, content, metadata)`:

- `workspaceId`: resolved workspace (same as intake)
- `content`: `"سؤال التوضيح: <question>\nالإجابة: <answer>"`
- `metadata`: `{ type: "context", priority: "medium", tags: ["clarification"], startupId }`
- Fail-soft: try/catch → trace warning only, run continues
- Storage happens when answers are merged (after clarification gate passes)

### 2.7 Types

`AgentInput` (types.ts:344): add `clarification_answers?: string[]`
`SessionPhase` (types.ts:391): add `"clarification_needed"`

## 3. Caps & Budgets

- Questions hard cap: 5 (`.slice(0, 5)`)
- Clarification generation counts as 1 tool call in the global budget (`BUDGET $0.50 / 20 calls / 90s`)
- Continuity Layer embedding (if used) counts toward Gemini cost; storage failure is fail-soft so it never breaches budget

## 4. Failure modes

| Failure | Behavior |
|---|---|
| Planner question generation fails | `questions = []` → no clarification pause → pipeline continues with original idea |
| Continuity Layer storage fails | trace warning, run continues |
| Client submits empty answers | filtered out; if all empty and clarification still needed → re-emit `clarification_needed` |
| `clarification_answers` present but clarification not needed | answers ignored (stored anyway if tags include clarification) |

## 5. Success criteria

1. `generateClarificationQuestions` returns ≤5 questions for any input (verified by test)
2. Vague idea + no answers → SSE `clarification_needed` with questions, stream ends (verified by test)
3. Vague idea + answers → merged idea flows through intake (verified by test)
4. Q&A stored in `continuity_memory` with `tags: ["clarification"]` (verified by test)
5. Storage throw → fail-soft, done event still emitted (verified by test)
6. `out_of_scope` intent OR ambiguity >= 0.6 → clarification needed (verified by test)
7. `npm run typecheck` EXIT 0, `npm run lint` green, test suite 100% green

## 6. Open questions (deferred)

- Whether `clarification_answers` should also be stored as short-term session memory for same-session reuse (deferred: long-term Continuity Layer suffices for cross-session reuse)
- Whether clarification should be retrievable via `loadSessionContext` on subsequent runs (deferred: Q&A stored with `tags: ["clarification"]` is retrievable via `workspaceMemory.retrieve`)
