# Unit Economics — AI-OS Validation Copilot

- **Status:** Approved for implementation (FEAT-001)
- **Date:** 2026-11-29
- **Owner:** Founder / Business Layer
- **Source of numbers:** The Numeric Spine (`.agents/tasks/aios-business/plan.md`), mirrored in `pricing-strategy.md` §5. Every number below is canonical.
- **Convention:** every unverified figure is labeled **[estimate]** or **[hypothesis]**. The product's own adversarial standard (`packages/tools/adversarial.ts:192-197`: CAC < 1/3 LTV, payback < 12 months) is applied to AI-OS itself at the end of this document.

---

## 1. COGS per validation [estimate — derivation shown]

A validation run is one executor task under the hard caps documented in the README architecture (max $0.50/task, 20 tool calls, 90s). Observed typical runs consume ~60% of the cap across the Gemini planner/verifier + Groq router + Exa grounding calls:

- Variable LLM/search spend per validation: **$0.30 [estimate]** — typical run ≈ 60% of the $0.50 task cap; the cap is a ceiling, not the expectation.
- Amortized platform per validation (Supabase compute, Vercel invocations, metering overhead, spread across runs): **$0.05 [estimate]**.
- **COGS per validation = $0.35.**

Sanity bound: at full quota usage the Pro plan consumes 20 × $0.35 = $7.00 variable; the executor cap guarantees this cannot exceed 20 × $0.50 = $10.00 even in the worst case — i.e., Pro gross margin has a hard floor of ($29 − $10)/$29 = 65% even at pathological usage. [derived]

## 2. Plan-level COGS and gross margins [derived]

| Plan | Variable (quota × $0.35) | Platform allocation | COGS/mo | Price | Gross margin |
|---|---|---|---|---|---|
| Pro | 20 × $0.35 = $7.00 | $1.00 | **$8** | $29 | ($29−$8)/$29 = **72%** |
| Team | 60 × $0.35 = $21.00 | $3.00 | **$24** | $99 | ($99−$24)/$99 = **76%** |
| Blended target | n/a | n/a | n/a | n/a | **75%** (band 70–80%, standard SaaS benchmark) |

Note: quota utilization < 100% in practice (typical SaaS utilization 60–80% [benchmark, standard practice]), so realized margins run above these floor figures; we model conservatively at full quota.

## 3. Fixed costs and burn [estimate — current provider list prices, verify day-of]

| Item | $/mo | Source |
|---|---|---|
| Supabase (Pro) | $25 | supabase.com/pricing, list price |
| Vercel (Pro) | $20 | vercel.com/pricing, list price |
| Upstash Redis | $10 | upstash.com/pricing, list price |
| Exa (search grounding) | $49 | exa.ai/pricing, list price |
| Apollo (ICP/prospect data) | $99 | apollo.io/pricing, list price |
| Railway (OR-Engine) | $5 | railway.app/pricing, list price |
| Misc (domains, email, monitoring) | $20 | estimate |
| **Total fixed infra** | **~$228/mo** | |

Total monthly burn (solo, pre-revenue, incl. tools/marketing/accounting): **~$1,800 [estimate]**.

## 4. CAC per channel [hypothesis — no paid acquisition has run yet]

| Channel | CAC | Basis |
|---|---|---|
| Incubator / accelerator referral | ~$50 | partner-led, near-zero media cost, founder's existing ecosystem relationships |
| SEO / public shareable memos (F-01) | ~$80 | content cost amortized |
| Product Hunt / launch spike | ~$120 | one-off launch, high competition |
| **Blended target** | **≤ $75** | mix-weighted |

## 5. LTV, LTV:CAC, payback [hypothesis on inputs, arithmetic derived]

- Blended ARPU: **$32** [hypothesis — mix of Pro $29, Team $99, EGP-local discounted seats]
- Gross margin 75%, average lifespan 24 months (4% monthly churn [hypothesis])
- **LTV = $32 × 0.75 × 24 = $576**
- **LTV:CAC = 576 / 75 = 7.7x blended**; conservative (CAC $120): 576/120 = **4.8x**. Target >3x — passed.
- **Payback = 75 / (32 × 0.75) = 75 / 24 = 3.125 ≈ 3.1 months.** The product's own adversarial test (`packages/tools/adversarial.ts:195`) demands <12 months — **passed with 4x headroom**.

## 6. Break-even [derived]

Contribution per paid Pro-equivalent = ARPU × GM = $32 × 0.75 = **$24/mo**.

Break-even = fixed burn / contribution = **$1,800 / $24 = 75 paid Pro-equivalents**; with a ~7% margin-of-safety buffer (churn/price mix), plan to **80**. At the Y1 point target of 300 paid, the product is ~4x past break-even; at the Y1 floor (100 paid) it is past break-even with headroom.

## 7. Three-year model [hypothesis — point target with range]

| Year | Market | Paid users | ARPU | Exit ARR arithmetic | ARR | Recognized revenue |
|---|---|---|---|---|---|---|
| Y1 | Egypt | 300 (100–500) | $30 | 300 × $30 × 12 = $108,000 | **$108k** | ~**$50k** (ramp) |
| Y2 | MENA | 1,200 (500–2,000) | $32 | 1,200 × $32 × 12 = $460,800 | **$460.8k** | ~**$250k** |
| Y3 | Global | 3,500 (2,000–5,000) + 5 enterprise/accelerator deals @ $12,000 | $32 | 3,500 × $32 × 12 = $1,344,000; + 5 × $12,000 = $60,000 | **$1,404,000 (≈$1.4M)** | ~**$900k** |

> **Consistency note (2026-11-29):** the FEAT-001 brief originally stated Y3 ARR as "$1.38M / $1,374,000"; that does not equal the sum of its own inputs. The corrected canonical value is **$1,404,000**, used here and in `pricing-strategy.md` §5. Downstream docs (BMC, GTM, pitch deck) must use $1,404,000 (≈$1.4M).

## 8. Cross-check: pricing × users = revenue; revenue − COGS = gross profit

**Year 1 (Egypt, exit run-rate):**
- Revenue (ARR): 300 paid × $30 × 12 = **$108,000** ✓
- COGS: revenue × (1 − 0.75 GM) = $108,000 × 0.25 = **$27,000**
- Gross profit: $108,000 − $27,000 = **$81,000** (= 75% GM) ✓
- Y1 recognized revenue ~$50k → COGS ~$12.5k → gross profit ~**$37.5k** ✓

**Year 2 (MENA, exit run-rate):**
- Revenue (ARR): 1,200 × $32 × 12 = **$460,800** ✓
- COGS: $460,800 × 0.25 = **$115,200**
- Gross profit: $460,800 − $115,200 = **$345,600** (= 75% GM) ✓
- Y2 recognized revenue ~$250k → COGS ~$62.5k → gross profit ~**$187.5k** ✓

**Year 3 (global, exit run-rate):**
- Revenue (ARR): (3,500 × $32 × 12) + (5 × $12,000) = $1,344,000 + $60,000 = **$1,404,000** ✓
- COGS: $1,404,000 × 0.25 = **$351,000**
- Gross profit: $1,404,000 − $351,000 = **$1,053,000** (= 75% GM) ✓
- Y3 recognized revenue ~$900k → COGS ~$225k → gross profit ~**$675k** ✓

All arithmetic is exact and internally consistent with the Spine in `pricing-strategy.md` §5.

## 9. The product's own test, applied to itself

`packages/tools/adversarial.ts:192-197` (the killer questions AI-OS asks users' startups):

| Adversarial question | AI-OS answer | Verdict |
|---|---|---|
| Is CAC < 1/3 of LTV? | CAC $75 vs LTV/3 = $192 | **Pass** |
| Is customer payback under 12 months? | 3.1 months | **Pass** |
| Is the unit economics margin defensible? | 72–76% GM by plan, blended 75% | **Pass** |
| Is the LTV based on measured churn or a guess? | **A guess — 4% monthly churn is a [hypothesis]**; replace with measured cohorts as soon as billing runs (F-09) | **Flagged honestly — this is the #1 number to replace with data** |

The one number with no evidence behind it is churn. Everything else is either a decision (prices), a derived value (margins, payback, break-even), or a labeled estimate (COGS, CAC). First billing cohort replaces the hypothesis.

---

*End of unit economics. Canonical Spine lives in `pricing-strategy.md` §5; env vars in `apps/web/.env.example`.*
