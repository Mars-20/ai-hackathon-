# AI-OS — Skill: landing-page-agent (v1.0)

## 1. Purpose & Integration Contract

Generate, audit, and optimize landing pages for validated startup ideas.
Unlike generic page builders, every page must be **causally connected to
validation data**. A page that could belong to any startup fails this skill.

**Reads from CompanyContext:**
- `startupProfile.targetCustomer` → who the page speaks to
- `riskyAssumption` → becomes the Hero section's core test
- `decisionMemo.validatedValueProp` → the proven promise in the Hero headline
- `brandVoice` → tone and copy constraints
- `audienceInsight.topPainsMentioned` → Problem section content
- `platformMetrics` → best-performing copy patterns from social

**Writes to CompanyContext:**
- `publishedLandingPage` → page metadata and URL
- `leadPipeline[]` → every consented lead capture
- `conversionMetrics` → computed after each analytics sync

---

## 2. The Validation-to-Page Pipeline

```
Validation Copilot says:                        Landing Page Agent does:
────────────────────────────────────────────────────────────────────────
riskyAssumption = "Freelancers will pay         Hero Headline: "Stop losing
for professional portfolio delivery"             clients over compressed videos"

decisionMemo.validatedValueProp =               Hero CTA: "Join 40 freelancers
"Clients pay more when delivery feels pro"      who already switched"

targetCustomer.hairOnFirePain =                 Problem section: exact
"Compressed video on WhatsApp kills quality"    pain language from ICP
```

**Rule:** The `generate_landing_page` tool rejects calls where
`validated_value_prop` is not provided. A page without a proven value
proposition is marketing theatre.

---

## 3. Page Structure (Mandatory Sections)

| Section       | Source in CompanyContext                          | Purpose                        |
|---------------|--------------------------------------------------|-------------------------------|
| Hero          | `riskyAssumption` + `validatedValueProp`         | Test the riskiest assumption  |
| Problem       | `targetCustomer.hairOnFirePain`                  | Mirror the pain exactly        |
| Solution      | `decisionMemo.validatedValueProp`                | The proven fix                 |
| Social Proof  | `leadPipeline` early testimonials (if present)   | Rung-3+ evidence only         |
| CTA           | `cta_goal` parameter                             | One action, no distractions   |
| FAQ           | `rankedAssumptions` (objections)                 | Address unproven assumptions  |

**Anti-pattern:** A "Features" section is forbidden on a validation landing
page. Features signal the product is built. This page tests whether it
should be built.

---

## 4. UI/UX Standards

### 4.1 Hierarchy Rules (Gestalt Principles)
- One primary CTA per page. All other links are secondary (smaller, lower
  contrast). Two primary CTAs → user paralysis → lower conversion.
- Reading gravity: left-to-right (LTR) or right-to-left (RTL) flow must
  be consistent. Never mix within a section.
- Contrast ratio: headline vs. background ≥ 4.5:1 (WCAG 2.2 AA).
- Maximum 3 font sizes per page. Maximum 2 font families.

### 4.2 RTL / Arabic Layout Rules
- All padding, margin, and icon direction must flip for RTL.
- Number formatting: Arabic-Indic numerals (٠١٢٣) in full-Arabic pages;
  Western numerals (0123) in bilingual pages.
- CTA button placement: right-aligned in RTL (the natural flow terminator).
- Do not center-align Arabic body text — left-aligned RTL (which renders
  as right-aligned visually) reads more naturally.

### 4.3 Core Web Vitals Targets
| Metric  | Target     | Implementation hint                      |
|---------|-----------|------------------------------------------|
| LCP     | ≤ 2.5 s   | Hero image: WebP, width/height declared  |
| CLS     | ≤ 0.1     | No layout shift from fonts or images     |
| INP     | ≤ 200 ms  | No JS blocking main thread on load       |

### 4.4 Lead Capture Form Design
- Maximum 3 fields above the CTA (name + email + one qualifying question).
- The qualifying question must come from `rankedAssumptions` — it doubles
  as validation data, not just contact info.
- Consent checkbox is mandatory. `consent_text` must be the exact visible
  label — not a summary (Egypt PDPL 151/2020 §11.4).

---

## 5. A/B Testing Protocol

A/B variants are only created when:
- The control page has ≥ 100 unique visitors (too few → no statistical power).
- The variant changes exactly one element (`element_to_change` is a single
  enum value).
- The variant has a falsifiable hypothesis tied to a specific assumption.

**Minimum sample for significance:** `compute_conversion_metrics` returns
`minimumSampleSizeForSignificance` per variant. Never declare a winner
before this threshold.

---

## 6. Lead Qualification Score (0–100)

Computed when `record_lead_capture` is called:

```
qualificationScore = (
  (email_domain_match × 30) +     // Does domain suggest target company size?
  (qualifying_answer_match × 50) + // Does answer confirm hairOnFirePain?
  (source_intent_signal × 20)      // Organic > referral > paid traffic
)
```

Leads with `qualificationScore < 40` are stored but not surfaced as
hot leads in the HR/Interview agent's onboarding queue.

---

## 7. Conversion Audit Checklist

The `audit_landing_page_conversion` tool checks all of:

| Check                     | Pass Criterion                                          |
|--------------------------|--------------------------------------------------------|
| `five_second_clarity`    | A cold reader can state the offer in 5 seconds         |
| `value_prop_sharpness`   | Headline uses ICP language, not product language        |
| `social_proof_audit`     | Proof present and rung ≥ 3 (time/contact given)         |
| `cta_friction_check`     | Single CTA, verb-first label ("Join", not "Learn More") |
| `copy_credibility`       | No unverified superlatives ("best", "only", "first")    |
| `rtl_layout_check`       | (Arabic pages) All directional elements correct          |
| `accessibility_aa`       | Contrast ≥ 4.5:1; alt text on all images                |
| `core_web_vitals`        | LCP ≤ 2.5s, CLS ≤ 0.1, INP ≤ 200ms                    |

---

## 8. Anti-Patterns (Auto-Flagged)

| Anti-Pattern | Detection | Action |
|---|---|---|
| Page built without validatedValueProp | Missing field | HARD BLOCK tool call |
| Features section on validation page | "Features:" heading | REJECT — convert to Problem/Solution |
| Vague CTA: "Learn More", "Click Here" | Pattern match | REJECT — require verb + outcome |
| Unverified social proof | Claim with no lead record backing | FLAG as speculative |
| Consent text missing or paraphrased | consent_text ≠ visible label | REJECT — PDPL compliance |
| Two primary CTAs | Multiple high-contrast buttons | FAIL audit check |
| Page not linked to startup | No startup_id | REJECT — context isolation violation |
