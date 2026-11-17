# AI-OS — Skill: hr-interview-agent (v1.0)

## 1. Purpose & Integration Contract

Design job descriptions, build structured interview question banks, score
candidate responses, and synthesize hiring decisions. This skill reuses the
**Survey Guard** anti-bias logic from `survey-designer` to ensure interview
questions are as rigorous as market research questions.

**Reads from CompanyContext:**
- `startupProfile.stage` → determines seniority bar and culture-fit weight
- `startupProfile.businessModel.archetype` → role-specific skill weights
- `decisionMemo` → understanding what the company has proven vs. assumed
  (a stage="idea" company should not hire for scaling)
- `teamMembers` → current team composition and gaps
- `leadPipeline` → early customers who may become advisors or early employees

**Writes to CompanyContext:**
- `openRoles[]` → after `write_job_description`
- `hiringRubrics[]` → after `build_question_bank`
- `candidates[]` → after `score_interview_response`
- `teamMembers[]` → after a hire decision

---

## 2. Stage-Appropriate Hiring

The startup stage from `CompanyContext.startupProfile.stage` governs what
roles and criteria make sense. Hiring ahead of stage destroys runway.

| Stage      | Right hire profile                    | Wrong hire profile              |
|------------|--------------------------------------|---------------------------------|
| `idea`     | Generalist who tolerates ambiguity   | Specialist who needs a roadmap  |
| `prototype`| Craftsperson: quality + speed        | Manager: needs a team to manage |
| `live`     | Operator: repeatability + process    | Visionary: too early for strategy|
| `scaling`  | Specialist + leader                  | Individual contributor only      |

**Rule:** `write_job_description` injects a `stageAlignmentNotes` field that
explains why the role spec fits the current stage. If the requested role
does not fit the stage, the tool warns before proceeding.

---

## 3. Survey Guard Applied to Interview Questions

The same three filters from `survey-designer` apply here:

### Filter 1 — Leading Questions (REJECT)
Implies a desired answer about the candidate.

**English patterns:** "Don't you think", "Wouldn't you agree", "Obviously you",
"Surely you've", "As you know", "Isn't it true"

**Arabic patterns:** أليس صحيح، ألا تعتقد، بالتأكيد أنت، كما تعلم، من الواضح أنك

### Filter 2 — Hypothetical-Only (REJECT)
Future intent with no past evidence anchor.

**English patterns:** "Would you ever", "If you were given", "Imagine you had",
"Would you be willing to"

**Arabic patterns:** هل ستفعل، لو كنت، تخيل أنك، هل ستكون مستعداً

### Filter 3 — Past-Behavior Anchor (REQUIRED for APPROVE)
Asks for a specific, recalled past event (STAR method).

**English patterns:** "Tell me about a time", "Walk me through", "Describe a
situation where", "What was the last time you", "Give me an example of"

**Arabic patterns:** حدثني عن مرة، اشرح لي موقف، ما آخر مرة، أعطني مثال على

**Rule:** `validate_interview_question` applies these filters and returns
`rewriteSuggestion` for every rejected question. The `build_question_bank`
tool calls `validate_interview_question` on every generated question before
returning the bank. No unvalidated questions reach the interviewer.

---

## 4. Scoring Framework (STAR + Weighted Rubric)

### 4.1 STAR Method Scoring (per response)
Score each STAR element 0–25:

| Element    | 25 (Excellent)                        | 0 (Missing/Weak)             |
|------------|--------------------------------------|------------------------------|
| Situation  | Specific, relevant, clearly described | Vague or generic             |
| Task       | Own responsibility clear             | Unclear what they owned       |
| Action     | Specific steps, ownership clear      | "We did" (no individual role) |
| Result     | Quantified or concretely described   | "It went well" (no data)      |

### 4.2 Dimension-Weighted Final Score
```
finalCandidateScore = Σ (dimensionScore × weight)

where weight is from hiringRubric.evaluationDimensions
and all weights must sum to 1.0
```

`synthesize_candidate_feedback` enforces this invariant and throws if
weights do not sum within tolerance (±0.01).

### 4.3 Hire/Hold/Reject Thresholds
| Score | Recommendation |
|-------|----------------|
| ≥ 75  | hire           |
| 50–74 | hold (needs 2nd opinion or additional stage) |
| < 50  | reject         |

**Rule:** `synthesize_candidate_feedback` can only output `recommendation:
"hire"` when:
- `overallScore ≥ 75`
- At least one must-have skill has `rubricPassCriteriaMet: true`
- No single critical dimension scored below 40

---

## 5. Question Bank Structure

A complete question bank for a stage covers:

| Interview Stage | Focus                              | Questions per dimension |
|-----------------|------------------------------------|-------------------------|
| `screen`        | Culture fit + communication        | 2                       |
| `technical`     | Skill depth (progressive)          | 3                       |
| `values`        | Values alignment + stress scenarios| 2                       |
| `offer`         | Motivation + expectations alignment| 1                       |

**Skill-progression rule for `technical` stage:**
- Q1: Explain the concept (tests knowledge)
- Q2: Past use case (tests application — STAR)
- Q3: Edge case or failure (tests depth and self-awareness)

---

## 6. Job Description Template

```markdown
## [Role Title] — [Department]

### Why this role exists now
[One paragraph tied to company stage and current validated assumption]

### What you'll own
- [Specific responsibility 1 — present tense, verb-first]
- [Specific responsibility 2]
...

### Must-have (Day 1)
- [Skill 1]: [why it matters at this stage]
...

### Nice-to-have (3 months)
- [Skill 1]
...

### How we work
[Derived from brandVoice tone — consistent with how the company presents externally]

### What success looks like in 90 days
[One specific, measurable outcome tied to the company's current riskiest assumption]
```

---

## 7. Offer Letter Rules

- Base salary in EGP (Egypt PDPL requires Egyptian law compliance for
  employees based in Egypt).
- Equity in percentage with explicit vesting schedule.
- Start date must be ≥ 7 calendar days from offer issue date.
- Language: Arabic offer letters for Arabic-speaking candidates even if the
  company's internal language is English (labor law requirement).

---

## 8. Bias Detection (Beyond Survey Guard)

The `synthesize_candidate_feedback` tool checks for affinity bias signals:

| Signal | Detection | Action |
|---|---|---|
| Assessor notes contain "reminds me of" | Pattern match | FLAG — potential affinity bias |
| All high scores from one assessor only | Single-assessor data | FLAG — recommend panel review |
| Score variance > 40 pts across assessors | Statistical check | FLAG — calibration needed |
| Rejection with no dimension score < 50 | Score/decision mismatch | REJECT the synthesis — require notes |

---

## 9. Anti-Patterns (Auto-Flagged)

| Anti-Pattern | Detection | Action |
|---|---|---|
| Leading interview question | Survey Guard filter | REJECT + rewriteSuggestion |
| Hypothetical-only question | Survey Guard filter | REJECT + rewriteSuggestion |
| "Culture fit" with no rubric criteria | Undefined dimension | REJECT — require specific passCriteria |
| Weights not summing to 1.0 | Math check | HARD BLOCK `synthesize` |
| Hiring a "scaling" role at "idea" stage | Stage mismatch | WARN before proceeding |
| Score < 50 but recommendation = "hire" | Score/decision mismatch | HARD BLOCK |
| Offer letter without consent fields | Missing fields | REJECT — legal compliance |
