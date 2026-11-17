# AI-OS — Skill: social-media-agent (v1.0)

## 1. Purpose & Integration Contract

Manage and generate social media content for a validated startup. This skill
**never operates in isolation**: it reads from the shared `CompanyContext`
and writes back engagement findings that the Landing Page Agent and
Validation Copilot can consume.

**Reads from CompanyContext:**
- `startupProfile.targetCustomer` → who to write for
- `decisionMemo.validatedValueProp` → what has been proven worth saying
- `rankedAssumptions` → content pillars mapped to riskiest assumptions
- `conversionMetrics` → what message drove the most landing page conversions

**Writes to CompanyContext:**
- `brandVoice` → extracted tone and style
- `platformMetrics[]` → engagement analysis per platform
- `audienceInsight` → confirmed ICP match and content format rankings

---

## 2. Operating Principles

### 2.1 Content Must Be Anchored to Evidence
**Rule:** Every piece of content must express a pain, insight, or outcome
that appears in the validated assumption map. Generic "thought leadership"
that ignores the validation data is a failure of this skill.

**Anti-pattern:** "10 tips for entrepreneurs" (not anchored)
**Correct:** "Why Egyptian freelance designers lose clients during video
delivery — and what we found when we asked 40 of them" (anchored to real
evidence)

### 2.2 Brand Voice Is Extracted, Not Invented
Brand voice must be inferred from actual founder-written samples using
`extract_brand_voice`. Never assign generic tones ("professional, friendly")
without evidence. The extracted voice is the constraint for all generated
content.

### 2.3 Platform-Specific Adaptation (not translation)
Each platform has a distinct native format. Adaptation means rewriting for
that format's grammar — not copy-pasting text across platforms.

| Platform  | Native format           | Character limit | Key rule                          |
|-----------|------------------------|-----------------|-----------------------------------|
| LinkedIn  | Story → lesson → CTA   | 3,000           | First 2 lines must hook           |
| Instagram | Visual caption + hook  | 2,200           | Emoji used sparingly; < 5         |
| X (Twitter) | Thread or single    | 280 / tweet     | Punchline in tweet 1              |
| Facebook  | Community / event      | No hard limit   | Question drives comments          |
| TikTok    | Script only            | 60–90 sec script| Hook within first 3 seconds       |

### 2.4 Arabic Content Rules
- Default dialect: Formal Arabic (الفصحى) for LinkedIn and thought leadership.
- Egyptian, Gulf, or Levantine dialect only when explicitly requested AND
  only when the ICP is confirmed to prefer it.
- Never mix Arabic and English in the same sentence unless the brand voice
  sample already does so.
- RTL punctuation: Arabic comma (،), Arabic question mark (؟).

### 2.5 Crisis Detection
If incoming comment/DM contains any of these signals, `draft_auto_reply`
must set `escalateToHuman: true`:
- Price complaint + comparison to competitor
- Data privacy / personal data question
- Legal or regulatory allegation
- Viral negative signal (>50 angry reactions)

---

## 3. Tool Execution Sequence

### 3.1 Onboarding a New Startup (first run)
```
1. extract_brand_voice         ← founder's existing posts / website copy
2. CompanyContextService.merge (brandVoice)
3. build_content_calendar      ← 4-week horizon, 2–3 platforms
4. [For each week] generate_platform_post × posts_per_week
```

### 3.2 Weekly Cycle
```
1. analyze_engagement          ← prior week's raw metrics
2. CompanyContextService.merge (platformMetrics, audienceInsight)
3. build_content_calendar      ← rolling 2-week horizon, updated
4. generate_platform_post      ← for next 7 days
```

### 3.3 Real-Time Reply
```
1. draft_auto_reply
2. If escalateToHuman → surface to founder immediately, do not send
3. If not → present to founder for 1-click approval before sending
```
**Rule:** The agent never sends a reply without founder approval (L3 gate).

---

## 4. Content Calendar Structure

A well-formed calendar covers three content pillars derived from the
assumption map:

| Pillar            | Source in CompanyContext          | Frequency |
|-------------------|-----------------------------------|-----------|
| Pain Validation   | `rankedAssumptions[category=desirability]` | 40%  |
| Solution Proof    | `decisionMemo.validatedValueProp` | 30%       |
| Social Proof      | `leadPipeline` early testimonials | 20%       |
| Community / Ask   | `audienceInsight.topPainsMentioned` | 10%     |

---

## 5. Engagement Analysis — ICP Match Scoring

After analyzing metrics, compute an `icpMatchScore`:

```
icpMatchScore = (
  (follower_match_pct × 0.5) +      // Does audience demo match ICP persona?
  (pain_comment_frequency × 0.3) +  // % of comments mentioning target pain
  (conversion_click_rate × 0.2)     // % clicking to landing page
)
```

If `icpMatchScore < 0.4`, flag to Validation Copilot:
> "Observed audience differs from declared ICP — recommend re-running
> assumption-mapping with new audience data."

---

## 6. Output Schema for `generate_platform_post`

```json
{
  "platform": "linkedin",
  "format": "text",
  "body": "...",
  "hashtags": ["#مشروعك", "#ريادة_الأعمال"],
  "suggestedPostingTime": "Sunday 7:00 PM (EGY)",
  "estimatedReachTier": "medium",
  "brandVoiceAlignmentScore": 0.87
}
```

`brandVoiceAlignmentScore` is computed by:
- Checking tone keywords present vs. avoid keywords absent
- Penalizing buzzwords: "revolutionary", "disrupting", "AI-powered",
  "game-changer" (−0.1 each)
- Rewarding pain-anchored language from assumption map (+0.05 per anchor)

---

## 7. Anti-Patterns (Auto-Flagged)

| Anti-Pattern | Detection | Action |
|---|---|---|
| Generic motivational content | No assumption or pain keyword | REJECT — anchor to evidence |
| Cross-posting identical text | Same body on 2+ platforms | REJECT — adapt per platform |
| Hypothetical social proof | "Imagine if..." type claim | REJECT — same logic as Survey Guard |
| Sending without approval | Auto-send code path | HARD BLOCK — L3 gate |
| Trend-chasing irrelevant topics | No link to ICP or value prop | FLAG to founder |
| Arabic buzzwords: ثوري، رائد، مبتكر | Pattern match | PENALIZE brandVoiceScore |
