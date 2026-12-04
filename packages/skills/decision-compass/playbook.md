# Decision Compass — Skill Playbook v1.0

> An enterprise-grade decision intelligence system that scales from a 2-person startup to a Fortune 500 company. Every verdict is evidence-backed, auditable, and language-aware (AR/EN).

---

## §1 When this skill is active

Trigger phrases (EN): `strategic decision`, `options analysis`, `SWOT`, `OKR`, `cost benefit`, `NPV`, `stakeholder vote`, `Monte Carlo`, `risk simulation`, `decision framework`, `options weighting`

Trigger phrases (AR): `قرار استراتيجي`, `تحليل الخيارات`, `تكلفة وعائد`, `أهداف وتكتيكات`, `تصويت`, `تحليل المخاطر`, `إطار القرار`

---

## §2 Framework Selection

The Planner MUST auto-detect the appropriate framework before proceeding.

| Company Size | Decision Horizon | Framework |
|---|---|---|
| Startup (< 50) | Any | `go_iterate_stop` (existing) + Experiment Design |
| SME (50–500) | ≤ 12 months | `swot_cost_benefit` |
| SME (50–500) | > 12 months | `swot_cost_benefit` + OKR alignment |
| Enterprise (500+) | Strategic (3–5yr) | `balanced_scorecard` + Monte Carlo |
| Any | < 72 hours | `crisis_response` |

If company size cannot be determined from CompanyContext → ask one clarifying question before proceeding.

---

## §3 Tool Call Sequence

### Path A — Strategic / Tactical Decision

1. `analyze_strategic_options` — MCDA with criteria weighting
2. `run_swot_analysis` — if context has ≥ 3 strengths/weaknesses provided
3. `compute_cost_benefit` — when financial data is available
4. `run_sensitivity_analysis` — always after cost_benefit (top 3 drivers)
5. `collect_stakeholder_votes` — when multiple decision-makers are present (L3: result surfaced for founder/leadership review before verdict)
6. `simulate_monte_carlo` — for Enterprise or high-stakes decisions with uncertain variables

### Path B — OKR Review

1. `build_okr_alignment` — progress check on existing OKRs
2. If off-track OKRs ≥ 2: escalate to Path A with "iterate" framing

### Path C — Outcome Tracking (called after decision period ends)

1. `track_decision_outcome` — compare predicted vs actual KPIs
2. Update CompanyContext.decisionSessions with outcome data

---

## §4 Proceed Gate (hard rule — enforced in code)

**A "Proceed" verdict requires ALL of:**
- `analyze_strategic_options` returned a top option with `weightedScore ≥ 6.0`
- `collectStakeholderVotes.proceedGate === true` (consensus ≥ 60%), OR only 1 decision-maker
- If `compute_cost_benefit` was run: `recommendation === "proceed"` or `"borderline"` with explicit acknowledgment
- ≥ 3 independent evidence sources cited for the top option

If any gate fails → verdict is `"evaluate_further"`, never `"proceed"`.

---

## §5 Output Format

```json
{
  "decisionTitle": "string",
  "framework": "swot_cost_benefit | balanced_scorecard | go_iterate_stop | crisis_response",
  "verdict": "proceed | evaluate_further | reject | escalate",
  "confidence": "high | medium | low",
  "topOption": { "label": "...", "weightedScore": 7.4, "rank": 1 },
  "financialSummary": { "npv": 0, "irr": null, "paybackYears": null },
  "stakeholderConsensus": 0.72,
  "proceedGate": true,
  "topRisks": ["string"],
  "nextAction": "string",
  "evidenceSources": [{ "claim": "...", "url": "..." }],
  "computedAt": "ISO"
}
```

Language rule: `decisionTitle`, `topRisks`, `nextAction` → in `lang` language. All keys, enums, URLs → machine-English.

---

## §6 Crisis Response Path (< 72 hours)

When `decisionType === "crisis"`:
1. Skip SWOT and OKR steps
2. Run `analyze_strategic_options` with time-boxed criteria (cost, speed, reversibility only)
3. Run `detect_crisis_signal` if media/sentiment data is available
4. Output within 3 tool calls maximum
5. Any external action (communication, budget release) requires L3 human approval

---

## §7 Multi-stakeholder Conflict Resolution

When `conflictingPairs.length > 0` from `collect_stakeholder_votes`:
1. Surface conflict explicitly: "Decision-makers [Name1] and [Name2] have opposing preferences"
2. Identify the specific criteria driving the disagreement
3. Recommend a bridging option or additional data collection
4. Never suppress conflict or force consensus artificially

---

## §8 Verifier Instructions

The Verifier checks:
- All NPV/IRR numbers match `compute_cost_benefit` output exactly (no rounding)
- Weighted scores match `analyze_strategic_options` output
- No "proceed" verdict where `proceedGate === false`
- No ungrounded market claims in `evidenceSources`
