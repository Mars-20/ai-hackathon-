# Go-To-Market Strategy — AI-OS Validation Copilot

- **Status:** Approved for implementation (FEAT-002)
- **Date:** 2026-11-29
- **Owner:** Founder / Business Layer
- **Numeric spine:** figures copied verbatim from `pricing-strategy.md` §5 / `unit-economics.md`.
- **Convention:** every conversion rate is a **[hypothesis]** until instrumented; every market claim cites a source or is labeled.

---

## 1. The wedge

Egyptian pre-seed founders via incubator programs — **ITIDA, AUC Venture Lab, Flat6Labs, Falak**. Rationale: (1) the founder's ecosystem relationships make incubator referral the cheapest channel (**CAC ~$50 [hypothesis]**, `unit-economics.md` §4); (2) incubators already *require* validation deliverables from cohort companies — AI-OS is the instrument that produces them (auditable decision memos with full trace); (3) one bulk-seat relationship activates 10–50 users at once (**$19/seat/mo, min 10 seats**, `pricing-strategy.md` §3); (4) Arabic-first + PDPL posture is a real differentiator in this exact market (see `competitive-analysis.md`).

## 2. Three phases

### Phase 1 — Egypt (months 1–6)

- **Goal: 100 paying users by M6** [hypothesis — point target inside a 100–500 Y1 range].
- 3–5 incubator partnerships signed; bulk seat licenses embedded in cohort programs.
- Word of mouth seeded by shareable decision memos (watermarked Free tier).
- **Activation metric: first validated decision memo within 7 days of signup** — the north-star onboarding event.
- **Week-4 retention target >40%** [hypothesis].
- Pricing: EGP-local dual pricing live (Pro EGP 349/mo, Team EGP 1,149/mo for Egyptian residents; $29 / $99 international, per `pricing-strategy.md` §3.1).

### Phase 2 — MENA (months 7–12)

- **Goal: 1,000 paying users by M12** [hypothesis — inside the Y2 500–2,000 range].
- Arabic-first SEO: public shareable memos (roadmap F-01) as the organic surface; every free-tier shared validation is a landing page.
- Product Hunt Arabic launch + English launch spike (CAC ~$120 [hypothesis]).
- Expand incubator motion to Gulf/North-Africa programs.

### Phase 3 — Global (Y2+)

- English SEO at scale; Composio integrations marketplace (1,000+ integrations, already integrated).
- API marketplace (roadmap F-10) on the built white-label/public-API OAuth infrastructure.
- Supports the Y3 target: **3,500 paid + 5 enterprise/accelerator deals @ $12,000 → $1,404,000 ARR** [hypothesis, `unit-economics.md` §7].

## 3. Sales funnel (7 steps, conversion hypotheses)

| # | Funnel step | Target rate |
|---|---|---|
| 1 | Visitor → Sign up | **5–8%** [hypothesis] |
| 2 | Sign up → Trial (3 free validations consumed) | product-gated (Free quota = 3 validations/month) |
| 3 | Trial → **First memo completed = activation** | **60% of signups** [hypothesis] |
| 4 | Trial quota consumed | **40%** [hypothesis] |
| 5 | Trial consumed → Plan request | **25% of trial-consumed** [hypothesis] |
| 6 | Plan request → Paid | **80% of requests, pending PSP** [hypothesis] |
| 7 | Paid → retained (week-4 / M2) | retention >40% wk-4 [hypothesis] |

**End-to-end sanity check [derived]:** 100 visitors → 6 signups (6%) → ~3.6 activated (60%) → ~2.4 trial-consumed (40%) → ~0.6 plan requests (25%) → ~0.48 paid (80%) ≈ **0.5% visitor→paid**, i.e. **CAC ≈ $20–$150 depending on visitor cost** — consistent with the blended CAC target of ≤$75 only if organic/incubator traffic dominates paid. This is why Phase 1 is partnership-led, not ad-led.

**PSP dependency (GAP-RSK-01, `risk-register.md`):** the funnel currently ends in **manual plan approval** (subscription_requests flow, already built) until a payment service provider is integrated (Paymob/Fawry for EGP, Kashier, or Stripe for USD — seed use-of-funds item). Manual approval is acceptable at 100 users; it does not scale to 1,000.

## 4. CAC / LTV economics (cross-referenced from `unit-economics.md` §4–6)

- CAC per channel [hypothesis]: incubator referral **~$50**, SEO **~$80**, Product Hunt **~$120**, blended **≤$75**.
- LTV **$576** ($32 ARPU × 75% GM × 24-month lifespan, 4% monthly churn [hypothesis]).
- **LTV:CAC = 7.7x** blended (4.8x conservative at CAC $120) — passes the product's own adversarial test (CAC < 1/3 LTV; `packages/tools/adversarial.ts:192-197`).
- **CAC payback = 3.1 months** (75 / (32 × 0.75)) — passes the <12-month adversarial bar with 4x headroom.
- Unit cost anchor: COGS **$0.35/validation** [estimate] → 72% Pro / 76% Team gross margins (see `unit-economics.md` §1–2), so every user the funnel adds is margin-positive from month 4.
- Break-even: **75 paid Pro-equivalents**, plan to **80**; M6 target of 100 paid clears it, Y1 target of 300 is ~4x past it.

## 5. Channel playbook (Phase 1 detail)

1. **Incubator partnerships:** map cohort calendars; offer each cohort 10–50 seats at $19/seat/mo; success metric = activated seats (first memo in 7 days), not seats sold.
2. **Public memos / SEO (F-01):** ship share pages; measure referral signups per shared memo.
3. **Word of mouth:** every decision memo carries provenance (trace panel) — the share artifact is the ad.
4. **Launch (Phase 2):** Product Hunt (EN + AR community press), CAC budget-capped at $120/user.

## 6. Activation and retention mechanics

- Activation is a **product event**, not a marketing one: intake → assumption map → experiment → memo within 7 days. The 9-capability pipeline (README "What It Does") is the activation path.
- Retention lever: the *next cheapest experiment* appended to every memo — the product tells the user what to do next, so returning is rational.
- Churn hypothesis (4% monthly) is the **#1 number to replace with the first billing cohort** (`unit-economics.md` §9); instrument from day one.

## 7. Kill / pivot criteria

- M6 with <3 incubator partnerships signed → double down on partnerships or pivot channel mix (per the assumptions register in `risk-register.md`).
- Activation <30% of signups at M3 → onboarding rework before any spend.
- Manual-approval bottleneck visible above ~200 paid users → PSP integration becomes the top engineering priority (GAP-RSK-01).

---

*End of GTM strategy. Cross-references: `pricing-strategy.md` (tiers, EGP dual pricing), `unit-economics.md` (CAC/LTV/payback arithmetic), `business-model-canvas.md` (segments, channels), `competitive-analysis.md` (why the wedge holds), `risk-register.md` (GAP-RSK-01 PSP, GAP-RSK-07 FX).*
