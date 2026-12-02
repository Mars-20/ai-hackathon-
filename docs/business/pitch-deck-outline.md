# Investor Pitch Deck — AI-OS Validation Copilot

- **Status:** Ready for slide assembly (FEAT-003)
- **Date:** 2026-11-29
- **Framework:** 10-slide investor deck (source: `extract/pitching (1).pptx`, mirrored in `packages/skills/startup-methodology/playbook.md:134-137`)
- **Numeric spine:** all figures from `pricing-strategy.md §5` — $29 Pro / $99 Team / $0.35 COGS / $576 LTV / $75 CAC / 7.7x LTV:CAC / 3.1-month payback / $1,404,000 Y3 ARR / $350k seed ask.
- **Convention:** every number is labeled by nature (decision / derived / estimate / hypothesis) per the Spine.

---

## Slide 1 — The Problem

**Headline:** "Founders fail on validation, not execution."

**Body (lifted verbatim from README intro + spec §"The Problem"):**
> The problem: founders fail on validation, not execution — building on opinions and polite lies ("great idea!") instead of evidence.
> The two skipped steps: structured assumption testing before building, and primary evidence from real, consenting people.

**Supporting data points (cite sources when presenting live; re-verify day-of):**
- CB Insights post-mortem data consistently shows "no market need" as the #1 startup failure reason (~42% across studies) — [hypothesis label: verify specific % from cbinsights.com/research/startup-failure-reasons-top at time of deck].
- The typical founder spends 6–18 months building before the first real customer signal [estimate — from founder's ecosystem experience and training corpus].

**What to show:** the actual product is the pitch — no slides, one live run (per `docs/demo-script.md` beat 1).

---

## Slide 2 — The Solution

**Headline:** "An AI co-founder that refuses to tell you GO until you have real evidence."

**Body (the 9-capability table, lifted from README "What It Does"):**

| # | Capability | Output |
|---|---|---|
| 1 | Startup Intake (AR/EN) | Structured startup profile |
| 2 | Assumption Mapping | Ranked risk map (desirability/viability/feasibility) |
| 3 | Market Research | Cited claims table — `insufficient evidence` when sources are absent |
| 4 | ICP Sizing | Prospect counts from Apollo (research-only, never leads) |
| 5 | Experiment Design | Hypothesis + pass/fail criteria + cost |
| 6 | Survey Guard | Leading/hypothetical-only question rejection (EN+AR, deterministic) |
| 7 | Primary Evidence Analysis | Commitment-ladder rung breakdown + stats |
| 8 | Decision Memo | Go / Iterate / Stop / Test More + confidence tier |
| 9 | Full Trace | Every tool call, cost, latency — auditable |

**Key differentiator to surface verbally:** the product is not an advisor — it is an *enforcer*. The Go gate is in code, not in prompt etiquette.

---

## Slide 3 — The Underlying Magic

**Headline:** "The only validation tool that enforces an evidence gate in code."

Three proprietary mechanics (each one from the README, codebase-verifiable):

**1. The Verifier (anti-hallucination core)**
> "Compares Planner draft vs actual tool results. Strips/flags unmatched claims. Never skipped to save latency." — README Architecture table.
> Source: `apps/web/src/app/api/agent/route.ts`. Comparable: ChatGPT has no equivalent enforcement layer; it answers.

**2. The Commitment Ladder (evidence grading)**
> Five-rung evidence scale from "opinion" (rung 1, polite fiction) to "commitment" (rung 5, money/signature). Go requires rung-4+ × 3 independent sources AND n≥30 quant or n≥12 saturated interviews — enforced in `apps/web/src/lib/utils.ts:118-140`.
> No validation tool on the market grades evidence quality before issuing a verdict.

**3. The Survey Guard (bias prevention)**
> Deterministic leading/hypothetical-only question rejection in English and Arabic via regex + logic — `apps/web/src/lib/utils.ts:22-108`. Rejects "Would you pay $20/month?" as a hypothetical. Requires past-behavior anchors. No competitor (Typeform, SurveyMonkey) enforces question quality before collection.

**Arabic-first + PDPL compliance:** intake, assumption mapping, survey guard, and market research work in Arabic (formal default, dialect on ICP confirmation); consent infrastructure complies with Egypt Law 151/2020 + Decree 816/2025, enforcement deadline 31 Oct 2026 (passed — compliance already in production DB via `supabase/migrations/`).

---

## Slide 4 — Business Model

**Headline:** "Freemium SaaS — $0 → $29 → $99 — with enterprise and API upside already built."

**Tiers (from `pricing-strategy.md §3`, canonical):**

| Tier | Price | Quota | Key gate |
|---|---|---|---|
| Free | $0 | 3 validations/mo | Watermarked memos → growth loop |
| Pro | **$29/mo** (EGP 349/mo local) | 20 validations/mo | Full trace + export |
| Team | **$99/mo** (EGP 1,149/mo local) | 60 pooled/mo, 5 seats | Shared workspace + API |
| Enterprise | from $499/mo + usage; $19/seat/mo bulk (min 10 seats) | custom | White-label (already built) |

**Economics summary:**
- COGS/validation: **$0.35** [estimate] — well inside the $0.50/task executor cap.
- Pro gross margin: **72%**; Team: **76%**; Blended target: **75%** [derived].
- LTV: **$576** / CAC ≤ $75 blended / LTV:CAC **7.7x** / Payback **3.1 months** [hypothesis on churn; arithmetic derived — passes the product's own adversarial test, `packages/tools/adversarial.ts:192-197`].
- Break-even: **75–80 paid Pro-equivalents** [derived from $1,800/mo burn and $24 contribution margin].

**What to emphasize verbally:** the enterprise and API surfaces (white-label, `tenant_customizations`, OAuth public API) are **already built** — the business model is ahead of the commercial layer, which is exactly what the seed round closes.

---

## Slide 5 — Go-To-Market Plan

**Headline:** "Egypt first via incubators → MENA via Arabic SEO → Global via integrations."

**Three-phase plan (from `gtm-strategy.md`):**

**Phase 1 — Egypt, months 1–6:**
- Wedge: 3–5 incubator partnerships (ITIDA, AUC Venture Lab, Flat6Labs, Falak) with bulk seat licenses at $19/seat/mo.
- Activation: first validated decision memo within 7 days of signup.
- Goal: 100 paying users by M6 [hypothesis].
- CAC via incubator referral: ~$50 [hypothesis].

**Phase 2 — MENA, months 7–12:**
- Arabic-first SEO: every free-tier shared memo is a landing page (roadmap F-01, already specified).
- Product Hunt (AR + EN) launch.
- Goal: 1,000 paying users by M12 [hypothesis].

**Phase 3 — Global, Y2+:**
- Composio integrations marketplace (1,000+ integrations — **already integrated and deployed**).
- API marketplace (F-10 — white-label infrastructure already in production DB).
- Goal: 3,500 paid + 5 enterprise deals by Y3 → **$1,404,000 ARR** [hypothesis, `unit-economics.md §7`].

**7-step funnel (conversion hypotheses):**
Visitor (5-8% signup) → Trial (3 free) → Activation (60%) → Quota consumed (40%) → Plan request (25%) → Paid (80%) → Retained (>40% week-4).
End-to-end ~0.5% visitor→paid — consistent with CAC ≤$75 only on partnership/organic traffic (why Phase 1 is partnership-led, not ad-led).

---

## Slide 6 — Competitive Analysis

**Headline:** "No incumbent enforces an evidence gate. We do, in code."

**Positioning map (evidence-rigor × MENA-localization):**
```
 MENA-localization (high)
        ▲
        │
  1.0 ─ │  ● AI-OS (target: 9/10 / 9/10)
        │
        │                          ○ LeanStack   ○ Strategyzer
        │   ○ Typeform+AI          (framework rigor, zero MENA)
        │   ○ SurveyMonkey
        │   ○ Validately
  0.0 ─ │   ○ ChatGPT/Claude       ○ Crunchbase   ○ Consultant
        └─────────────────────────────────────────────────►
                            evidence-rigor (high →)
```

**Key gap AI-OS fills vs each named competitor (from `competitive-analysis.md §2`):**
- **ChatGPT/Claude:** no Go gate, no evidence collection, no Arabic, no PDPL.
- **LeanStack/Strategyzer:** static canvas — user does all the work, no verdict.
- **Typeform/SurveyMonkey:** no leading-question guard, no commitment-ladder analysis.
- **Validately/UserTesting:** real primary research but enterprise pricing (~$30k/yr), no integrated verdict.
- **Consultant/agency [the real alternative]:** $2,000–$10,000 and 4–8 weeks [estimate]. AI-OS: under an hour at $29/mo ≈ 1.5% of the alternative's cost.

**Moat today:** Arabic-first + PDPL compliance + Verifier (execution moat — specific, costly engineering to replicate).
**Moat tomorrow:** longitudinal outcome-calibration data (F-06, roadmap) — structural data moat once the flywheel runs.

---

## Slide 7 — Team

**Headline:** "Built by a founder who has lived this problem twice."

**Founder:**
- Two prior startups — the validation failures and lessons from both directly shaped this product's methodology.
- The `extract/` training corpus (Business Plan, Business Model Canvas, Lean Startup, Pitching, Marketing, Operations management frameworks) is the founder's distilled domain expertise, now embedded in the product's playbooks.
- Full-stack product builder (shipped `apps/web/`, 4 agents, OR engine on Railway, Composio integration, PDPL-compliant consent infrastructure — solo, production-deployed).

**Advisory / ecosystem [to be populated with real names before presenting]:**
- Accelerator relationships being developed (target: ITIDA, AUC Venture Lab) — also Phase 1 GTM channels.
- Key partners already integrated: Composio (1,000+ integrations), Apollo (ICP data), Google (Gemini grounding), Railway (OR engine).

**Key-man risk (disclosed honestly, per `risk-register.md` GAP-RSK-04):**
- Solo founder today; seed round allocates 20% to first senior full-stack hire (M6 milestone).
- Engineering documentation and playbook coverage reduce bus-factor risk; `docs/runbook-validation.md` and all playbooks are operational without the founder present.

---

## Slide 8 — Financial Projections

**Headline:** "75 paid to break-even → 300 by Y1 → $1.4M ARR by Y3."

**Unit economics (all arithmetic shown, `unit-economics.md §5-8`):**

| Metric | Value | Nature |
|---|---|---|
| COGS/validation | $0.35 | estimate |
| Pro gross margin | 72% | derived |
| Team gross margin | 76% | derived |
| Blended GM | 75% | target |
| Blended ARPU | $32 | hypothesis |
| LTV | $576 | hypothesis (inputs) / derived (arithmetic) |
| Blended CAC | ≤$75 | hypothesis |
| LTV:CAC | 7.7x (4.8x conservative) | derived |
| CAC payback | 3.1 months | derived |
| Break-even | 75–80 paid | derived |
| Monthly burn | ~$1,800 | estimate |

**3-year model:**

| Year | Market | Paid users | ARR | Recognized revenue |
|---|---|---|---|---|
| Y1 | Egypt | 300 (100–500) | **$108,000** | ~$50k |
| Y2 | MENA | 1,200 (500–2,000) | **$460,800** | ~$250k |
| Y3 | Global | 3,500 (2–5k) + 5 enterprise | **$1,404,000** | ~$900k |

Arithmetic cross-check (shown to investors on request):
- Y1: 300 × $30 × 12 = $108,000 ✓
- Y2: 1,200 × $32 × 12 = $460,800 ✓
- Y3: (3,500 × $32 × 12) + (5 × $12,000) = $1,344,000 + $60,000 = $1,404,000 ✓
- All GMs: (Price − COGS) / Price — shown in `unit-economics.md §2` ✓

**#1 assumption to replace with data:** 4% monthly churn (drives LTV) — instrument from first billing cohort.

---

## Slide 9 — Current Status & Milestones

**Headline:** "P0 complete, deployed, 4 agents live, compliance in production."

**What is built and deployed today:**

| Capability | Status | Evidence |
|---|---|---|
| Core validation loop (9 capabilities) | ✅ Deployed (Vercel) | README "What It Does" |
| Survey guard (EN+AR deterministic) | ✅ Deployed | `apps/web/src/lib/utils.ts:22-108` |
| Evidence ladder + Go gate | ✅ Deployed | `utils.ts:118-140`; e2e tested |
| Social Media Agent | ✅ Implemented | `packages/skills/social-media-agent/` |
| Landing Page Agent | ✅ Implemented | `packages/skills/landing-page-agent/` |
| HR Interview Agent | ✅ Implemented | `packages/skills/hr-interview-agent/` |
| Trial paywall + entitlements | ✅ Deployed | `supabase/migrations/20240101000010_trial_paywall.sql` |
| White-label / multi-tenant DB | ✅ Built | `supabase/migrations/20261016000000_white_label.sql` |
| PDPL consent infrastructure | ✅ Deployed | Migrations 20261129* series |
| OR Engine (optimization) | ✅ Deployed (Railway) | `https://or-engine-production.up.railway.app` |
| Composio (1,000+ integrations) | ✅ Integrated | `packages/tools/composio.ts` |
| **Pricing (env values)** | ⚠️ Set in .env.example; needs PSP | `apps/web/.env.example` (FEAT-001) |
| **Payment rail (PSP)** | 🔲 Seed milestone M2 | Paymob/Fawry (EGP) + Stripe (USD) |

**Use of $350k seed (18-month runway):**

| Allocation | % | $ | Milestone |
|---|---|---|---|
| Product / engineering (PSP integration, F-04 semantic cache) | 40% | $140k | PSP live M2; 100 paying M6 |
| GTM (incubator partnerships, Arabic SEO) | 30% | $105k | 3 incubator deals M4; 1,000 paying M12 |
| First hire (senior full-stack, M4) | 20% | $70k | Reduces key-man risk; accelerates F-06 |
| Compliance & ops (DPO appointment, accounting) | 10% | $35k | PDPL DPO appointed M2 |

---

## Slide 10 — The Ask

**Headline:** "$350,000 seed. 18-month runway to 1,000 paying users and $460k ARR."

**The ask:**
- **Amount:** $350,000 seed round [decision]
- **Instrument:** SAFE (Simple Agreement for Future Equity) or convertible note — standard for MENA/global pre-seed [hypothesis — instrument subject to term-sheet negotiation]
- **Runway:** 18 months at ~$1,800/mo burn + $5-10k/mo scaling spend post-PSP
- **Lead metric:** paying users (target 100 by M6, 1,000 by M12)

**What investors get:**
- Entry into the Egypt/MENA founder-tools category before it is contested.
- A product that is already deployed, compliance-ready, and 2–3 feature-sprints from revenue-collection.
- Upside path: $1,404,000 ARR by Y3 [hypothesis, `unit-economics.md §7`]; structural data moat from F-06 outcome calibration; enterprise/API surface already built.

**Milestones funded (against which $350k is deployed):**
1. M2: PSP live (Paymob/Fawry + Stripe); first paid subscriber.
2. M4: 3 incubator partnerships signed; first senior full-stack hired.
3. M6: 100 paying users; break-even cleared (75-paid threshold).
4. M12: 1,000 paying users; F-04 semantic cache live (COGS reduction); $460k ARR exit run-rate.
5. M15: F-06 calibration dashboard live (data moat initiated).
6. M18: Series A readiness — $1M ARR trajectory, measured churn replacing LTV hypothesis.

---

## Assembly notes

- Slides 1–3 can be assembled *today* from the README verbatim — the strongest slides.
- Slides 4–6 draw directly from `pricing-strategy.md`, `unit-economics.md`, `competitive-analysis.md`, and `gtm-strategy.md` — authored in FEAT-001/002.
- Slide 7 (Team) needs real advisor names inserted before investor meetings; solo-founder risk is disclosed honestly.
- Slides 8–10 use the Spine numbers above; all arithmetic is shown and cross-checked.
- **Preferred deck format:** not a PDF — a live product demo for slides 1–3; the remaining slides are backup for Q&A. Per `docs/demo-script.md`: "product is the pitch."

---

*End of pitch deck outline. Numeric spine in `pricing-strategy.md §5`; all cross-references at section footers; arithmetic in `unit-economics.md §8`.*
