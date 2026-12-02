# Pricing Strategy — AI-OS Validation Copilot

- **Status:** Approved for implementation (FEAT-001)
- **Date:** 2026-11-29
- **Owner:** Founder / Business Layer
- **Source of numbers:** The Numeric Spine (`.agents/tasks/aios-business/plan.md`). Every number in this document is canonical; all other `docs/business/` documents copy these verbatim.
- **Convention:** every unverified figure is labeled **[estimate]** or **[hypothesis]**. Benchmark prices are publicly advertised list prices and must be re-verified day-of (SaaS vendors reprice frequently).

---

## 1. Pricing philosophy

AI-OS is priced **value-based, benchmarked against MENA SaaS, and cost-checked** against the $0.50/task executor cap. Three lenses, one conclusion:

| Lens | Anchor | Implication |
|---|---|---|
| **Value-based** | The alternative to AI-OS is a consultant or market-research validation engagement: **$2,000–$10,000 and 4–8 weeks [estimate, based on the founder's lived experience running two prior startups and the consultant/market-research quotes observed in the Egypt/MENA ecosystem]**. AI-OS delivers a decision memo in under an hour at **72% gross margin (Pro)**. | A $29/mo Pro plan is ~1.5% of the alternative's cost. Pricing headroom is enormous; we deliberately price low to win the Egypt/MENA wedge first, then raise as evidence of willingness-to-pay accumulates. |
| **Cost-based** | COGS per validation **$0.35 [estimate — derivation in unit-economics.md]**. Pro plan consumes up to 20 validations → $7 variable + $1 platform allocation = **$8 COGS**, a **72% gross margin**. Team consumes 60 pooled → **$24 COGS**, **76% gross margin**. Both sit inside the healthy SaaS band of **70–80%** [benchmark, standard SaaS gross-margin practice]. | The floor is far below the price; we are not cost-constrained, we are value-constrained. |
| **Competitive** | Undercuts Clay ($149/mo) by 5x while covering a wider validation surface; premium to Notion ($8–16/mo) because the output is a **decision (GO/STOP verdict with an evidence ladder)**, not a document. | Premium-but-accessible: clearly cheaper than prosumer data tools, clearly more decisive than generic productivity SaaS. |

---

## 2. MENA / global SaaS pricing benchmarks

Publicly advertised list prices (re-verify day-of; SaaS vendors reprice often):

| Product | List price | Segment | Source |
|---|---|---|---|
| Typeform | $25–$50/mo | Surveys / forms (adjacent: founder surveys) | [typeform.com/pricing](https://www.typeform.com/pricing) — list price, publicly advertised, verify day-of |
| Clay | $149/mo (starter tier ~$134–149) | Sales/prospect intelligence (adjacent: ICP + lead generation) | [clay.com/pricing](https://www.clay.com/pricing) — list price, publicly advertised, verify day-of |
| Notion | $8–$16/mo per seat | Productivity / docs | [notion.com/pricing](https://www.notion.com/pricing) — list price, publicly advertised, verify day-of |
| Mixpanel | $20–$100+/mo | Product analytics | [mixpanel.com/pricing](https://mixpanel.com/pricing) — list price, publicly advertised, verify day-of |

**Read:** AI-OS Pro at $29 sits between Notion and Typeform, an order of magnitude under Clay, while delivering the evidence rigor none of them offer (verifier, evidence ladder, Arabic/MENA grounding, PDPL posture). This is the intended position: accessible to an Egyptian pre-seed founder, credible to a global one.

---

## 3. Proposed tiers (canonical — the Spine)

| Tier | USD price | Local (EGP, PPP) | Quota | Key gating / features |
|---|---|---|---|---|
| **Free** | $0 | n/a ($0 tier, no local price) | **3 validations / month** | Watermarked memos (public share pages carry branding → growth loop, roadmap F-01) |
| **Pro** | **$29/mo** | **EGP 349/mo** | **20 validations / month** | Full trace panel + export (CSV/PDF), no watermark |
| **Team** | **$99/mo** | **EGP 1,149/mo** | **60 pooled validations / month, 5 seats** | Shared workspace, API access (F-10 surface), admin/analytics |
| **Enterprise** | custom, from **$499/mo + usage** | n/a (custom quote) | custom | White-label (already built: `tenant_customizations`, migrations 20261016), retention policy, SSO/API, bulk **accelerator seats at $19/seat/mo (min 10 seats)** |

Overage policy (Pro/Team): metered at **$1.50 per validation-unit** beyond quota [hypothesis — first prices are experiments; instrumented conversion will decide], charged only on explicit opt-in to prevent surprise bills in a price-sensitive market.

### 3.1 EGP PPP local pricing (dual currency)

Egypt purchasing-power reality: a $29 international price is ~EGP 1,400+ at street FX — out of reach for a pre-seed Egyptian founder. We therefore run **dual pricing**: EGP-local (Egyptian-resident billing, EGP 349 Pro / EGP 1,149 Team) and USD-international (everyone else, $29 / $99). EGP 349 ≈ $7–11 at official/street FX [estimate — FX moves; reviewed quarterly]. The EGP-local price is a **deliberate wedge**: it monetizes the home market at a non-zero, accessible price while the USD price funds the model. Residency is validated via payment method country (PSP: Paymob/Fawry for EGP, Stripe for USD — decision recorded for the billing FEAT).

Rationale for EGP 349 (not EGP 149 or EGP 900): a typical Egyptian student/incubated founder's monthly discretionary spend on tools is EGP 200–500 [hypothesis — from founder's ecosystem experience]; EGP 349 is inside that band, and 10x below the EGP ~3,500+ cost of even one market-research engagement [estimate].

---

## 4. Monetization unit

**Per-validation metering inside a subscription** (hybrid, per roadmap F-09):

| Action | Validation-units |
|---|---|
| Standard validation run | **1.0** |
| Landing-page teardown | **0.5** |
| Memo refresh / re-run (cached) | **0.5** / **0.1** (cache hit, still metered: anti-abuse floor) |

This makes the free tier self-limiting, the paid tiers legible ("20 validations"), and future à-la-carte pricing (API, F-10) a natural extension of the same unit.

---

## 5. The Spine (canonical numbers — all other business docs copy verbatim)

| Number | Value | Nature |
|---|---|---|
| Pro price | **$29/mo** (EGP 349/mo local) | decision |
| Team price | **$99/mo** (EGP 1,149/mo local) | decision |
| Free quota | **3 validations / month** | decision |
| Pro quota | **20 validations / month** | decision |
| Team quota | **60 validations / month (5 seats, pooled)** | decision |
| Enterprise floor | **from $499/mo + usage**; accelerator bulk **$19/seat/mo, min 10 seats** | decision |
| COGS per validation | **$0.35** ($0.30 variable LLM within the $0.50/task cap + $0.05 amortized platform) | estimate |
| Pro COGS / gross margin | **$8/mo → 72%** | derived |
| Team COGS / gross margin | **$24/mo → 76%** | derived |
| Blended gross margin | **75%** (band 70–80%, SaaS benchmark) | target |
| Blended ARPU | **$32** | hypothesis |
| LTV | **$576** ($32 × 75% × 24-month avg lifespan, 4% monthly churn) | hypothesis |
| Blended CAC | **≤ $75** (incubator referral ~$50, SEO ~$80, Product Hunt ~$120) | hypothesis |
| LTV:CAC | **7.7x blended** / **4.8x conservative** (CAC $120); target >3x | derived |
| CAC payback | **3.1 months** (75 / (32 × 0.75) = 3.125) | derived |
| Break-even | **75 paid Pro-equivalents** ($1,800 / $24 contribution); plan to **80** for buffer | derived |
| Y1 (Egypt) | **300 paid (100–500), ARPU $30 → $108,000 ARR**, ~**$50k** recognized revenue | hypothesis |
| Y2 (MENA) | **1,200 paid (500–2,000), ARPU $32 → $460,800 ARR**, ~**$250k** revenue | hypothesis |
| Y3 (global) | **3,500 paid (2,000–5,000) + 5 enterprise/accelerator deals @ $12,000 → $1,404,000 ARR** (3,500 × $32 × 12 = $1,344,000 + 5 × $12,000 = $60,000), ~**$900k** revenue | hypothesis |

> **Consistency note (2026-11-29):** the FEAT-001 brief originally stated Y3 ARR as "$1.38M / $1,374,000", which does not equal the sum of its own inputs (3,500 × $32 × 12 + 5 × $12,000). The corrected canonical value is **$1,404,000 (≈$1.4M)**. All downstream documents use the corrected figure.

**Cross-check (arithmetic shown):**
- Y1: 300 × $30 × 12 = **$108,000** ARR ✓
- Y2: 1,200 × $32 × 12 = **$460,800** ARR ✓
- Y3: (3,500 × $32 × 12) + (5 × $12,000) = $1,344,000 + $60,000 = **$1,404,000** ARR ✓
- Pro GM: ($29 − $8) / $29 = 72.4% ≈ **72%** ✓
- Team GM: ($99 − $24) / $99 = 75.8% ≈ **76%** ✓
- LTV: $32 × 0.75 × 24 = **$576** ✓ ; LTV:CAC = 576 / 75 = 7.68 ≈ **7.7x** ✓ ; 576 / 120 = **4.8x** ✓
- Payback: 75 / (32 × 0.75) = 75 / 24 = 3.125 ≈ **3.1 months** ✓ (passes the product's own <12-month adversarial test, `packages/tools/adversarial.ts:195`)

---

## 6. Why these prices can move (review cadence)

First prices are experiments. Review quarterly against: free→Pro conversion (target ≥4% [hypothesis]), Pro quota utilization (raise quota before price — cheaper retention lever), EGP/USD FX drift, and COGS once the F-04 semantic cache lands (cache hits at 0.1 units push blended margin toward the top of the 70–80% band). Any change to a Spine number must be propagated to every `docs/business/` document in the same commit.

---

*End of pricing strategy. Canonical numbers live in §5; derived arithmetic lives in `unit-economics.md`.*
