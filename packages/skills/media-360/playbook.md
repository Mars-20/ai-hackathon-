# Media 360 — Skill Playbook v1.0

> Full-spectrum media intelligence: brand monitoring, sentiment analysis, crisis detection, competitive share of voice, and ads ROI. Covers the complete brand presence loop from listening to publishing to measuring.

---

## §1 When this skill is active

Trigger phrases (EN): `brand mentions`, `media monitoring`, `sentiment analysis`, `share of voice`, `ads performance`, `ROAS`, `crisis detection`, `media report`, `brand reputation`, `competitive intelligence`

Trigger phrases (AR): `ذكر العلامة`, `مراقبة الإعلام`, `تحليل المشاعر`, `حصة الصوت`, `أداء الإعلانات`, `تقرير الوسائط`, `سمعة العلامة`, `أزمة إعلامية`

---

## §2 Tool Call Sequence

### Path A — Brand Health Monitor

1. `monitor_brand_mentions` → retrieve mentions for date range
2. `analyze_sentiment` → per-mention sentiment scoring
3. `detect_crisis_signal` → check for negative spikes
4. `compute_share_of_voice` → brand vs competitors
5. If `isCrisis === true` AND `severity ≥ "medium"` → **STOP, escalate to L3** (never generate auto-reply without human approval)

### Path B — Ads Performance Review

1. `ingest_ads_campaign` → normalize raw campaign data
2. `compute_ads_roi` → full ROI breakdown by platform
3. If `overallRoas < 1.0` → flag as "below breakeven" and recommend immediate review
4. Write results to `CompanyContext.activeCampaigns`

### Path C — Full Media Report

1. Run Path A (mentions + sentiment + SOV)
2. Run Path B (ads ROI)
3. `generate_media_report` → unified report covering both
4. Write summary to `CompanyContext.mediaMentions`

### Path D — Crisis Response (triggered by Path A)

1. `detect_crisis_signal` returns `severity ≥ "medium"`
2. Surface to user: exact negative spike evidence, recommended action
3. **L3 gate**: any public response (social post, press release, email) requires explicit founder/leadership approval
4. `draft_auto_reply` (from Social Media agent) MAY be drafted but must NOT be published without L3 approval

---

## §3 Sentiment Scoring Rules

**Primary scorer:** `computeLexiconSentiment` — deterministic lexicon (Arabic + English). Score = (pos_hits - neg_hits) / total_hits.

**Secondary scorer:** LLM classification — ONLY used to refine topic extraction and emotion signals.

**Rule:** Final `sentimentScore` in output MUST come from the lexicon scorer, not from LLM prose. LLM never states "the sentiment is X" as a primary output.

**Arabic sentiment:** Use the AR lexicon in `media-360.ts`. Formal Arabic and Egyptian dialect both covered. Never mix dialects in a single sentiment assessment.

---

## §4 Source Requirements

Every `MentionRecord` MUST have a valid `sourceUrl`. Mentions without a verifiable URL:
- May appear in raw analysis as `sourceType: "other"`
- Cannot back numeric claims (share of voice, sentiment statistics)
- Must be labeled `[unverified source]` in any report

This mirrors the T1/T2/T3 grounding rule for market research.

---

## §5 Crisis Severity Thresholds

| Severity | Trigger | Action |
|---|---|---|
| `none` | negRatio < 20% AND no spike | Monitor normally |
| `low` | 20–39% negative OR small spike | Flag for weekly review |
| `medium` | 40–59% negative OR 0.4+ spike | Hourly monitoring, prepare response (L3) |
| `high` | ≥ 60% negative OR 0.8+ spike | Escalate immediately (L3 required) |

A `medium` or `high` crisis detection ALWAYS pauses the pipeline and surfaces to the user.

---

## §6 Ads ROI Benchmarks (AR/MENA region)

| Platform | Good ROAS | Acceptable ROAS | Below Breakeven |
|---|---|---|---|
| Meta (Facebook/Instagram) | ≥ 3.0 | 1.5–2.9 | < 1.5 |
| Google Search | ≥ 4.0 | 2.0–3.9 | < 2.0 |
| TikTok | ≥ 2.5 | 1.5–2.4 | < 1.5 |
| LinkedIn | ≥ 2.0 | 1.0–1.9 | < 1.0 |
| Snapchat | ≥ 2.0 | 1.0–1.9 | < 1.0 |

ROAS below breakeven must be surfaced prominently — never buried in a table.

---

## §7 Output Format

```json
{
  "reportType": "brand_health | ads_performance | full_media | crisis_alert",
  "brandName": "string",
  "period": { "start": "ISO", "end": "ISO" },
  "sentimentScore": -0.1,
  "sentimentLabel": "neutral",
  "crisisAlert": false,
  "shareOfVoice": 0.32,
  "topCompetitor": "string",
  "adsRoas": 2.8,
  "topPerformingPlatform": "meta",
  "topTopics": ["string"],
  "recommendedActions": ["string"],
  "evidenceSources": [{ "claim": "...", "url": "..." }],
  "computedAt": "ISO"
}
```

Language rule: `recommendedActions`, `topTopics` → in `lang` language. All numeric fields, keys, enums → machine-English.

---

## §8 Verifier Instructions

The Verifier checks:
- Sentiment scores come from lexicon computation, not LLM-stated values
- No `isCrisis: false` when `severity ≥ "medium"` exists in the data
- No auto-reply drafted when `requiresL3Approval === true` without explicit approval notation
- ROAS values match `compute_ads_roi` output exactly
- All mention sources have URLs; unverified sources labeled
