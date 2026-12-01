# Business Model Canvas — AI-OS Validation Copilot

- **Status:** Approved for implementation (FEAT-002)
- **Date:** 2026-11-29
- **Owner:** Founder / Business Layer
- **Numeric spine:** all figures are copied verbatim from `pricing-strategy.md` §5 and `unit-economics.md` (FEAT-001). Any change to a spine number propagates to this document in the same commit.
- **Convention:** every unverified figure is labeled **[estimate]** or **[hypothesis]**; every market claim cites a source or is labeled.

---

## Block 1 — Customer Segments

**Primary wedge: Egyptian pre-seed founders (solo or incubated).** The founder who has an idea, limited runway, and no validation discipline — the person the product's own problem statement describes: *founders fail on validation, not execution*. They currently validate by asking friends and receiving polite lies ("great idea!"), or by paying a consultant $2,000–$10,000 over 4–8 weeks [estimate — founder's lived ecosystem experience]. They work in Arabic or English interchangeably and are priced out of international SaaS at street FX, which is why dual EGP pricing exists (Pro EGP 349/mo local, $29 international, per `pricing-strategy.md` §3.1).

- Solo Egyptian pre-seed founders building their first or second startup
- Incubated founders inside ITIDA, AUC Venture Lab, Flat6Labs, or Falak cohorts (validation is already a cohort requirement — AI-OS is the tool that satisfies it)

**Secondary: MENA incubators and accelerators (B2B2C).** These organizations buy validation outcomes for their cohorts, not tools for individuals. They purchase **bulk seat licenses at $19/seat/mo (min 10 seats)**, embedded as the cohort's standard validation instrument. This segment converts one relationship into 10–50 activated users and is the primary Phase-1 volume channel (see `gtm-strategy.md`).

**Phase 2: global English-speaking early-stage founders.** Same job-to-be-done (evidence before build), served at the USD price point, from Phase 3 of the GTM (Y2+). The Y3 plan (3,500 paid + 5 enterprise/accelerator deals @ $12,000 → **$1,404,000 ARR**) lives in this segment mix.

## Block 2 — Value Proposition

**Validation Copilot — the only AI tool that refuses to tell you Go until you have real evidence.** It forces structured assumption testing and primary evidence from real, consenting people before you spend a dirham on build. The output is a **decision (Go / Iterate / Stop / Test More) with a confidence tier and the next cheapest experiment** — not a document, not a vibe.

For each segment:

- **Pre-seed founders:** "Stop guessing. In under an hour, get a risk-ranked assumption map, grounded market research, an experiment you can run this week, and a verdict you can defend to an investor." Quantified alternative: consultant/market-research validation **$2,000–$10,000 and 4–8 weeks [estimate]** vs. AI-OS **under an hour at $29–$99/mo** — roughly 1.5% of the alternative's cost (arithmetic in `pricing-strategy.md` §1).
- **Incubators/accelerators:** a standardized, auditable validation instrument for every cohort company — memos with a full trace (every tool call, verifier check, cost and latency logged), comparable across teams, in Arabic or English.
- **Global founders:** evidence-rigor that generic chatbots cannot offer — a Verifier model that strips unsupported claims, a Go gate enforced in code (`Go` requires rung-4+ commitment evidence ×3 sources, n≥30 or n≥12 saturated interviews), and a Survey Guard that rejects leading and hypothetical-only questions in English and Arabic (README, "Why Not a Generic Chatbot?" and "Evidence Quality" sections).

The mechanism, verbatim from the codebase: a chatbot *says "Go for it!" to please you*; the Validation Copilot **cannot output `Go` without rung-4+ evidence** — `if (verdict === "go" && !allowGo) verdict = "test_more"`.

## Block 3 — Channels

- **Incubator/accelerator partnerships (primary, Phase 1):** ITIDA, AUC Venture Lab, Flat6Labs, Falak — bulk-seat cohort deals, demo days, mentor-led introductions. Founder's existing ecosystem relationships make this the cheapest channel (CAC ~$50 [hypothesis]).
- **SEO via public shareable memos (roadmap F-01):** free-tier watermarked memos live on public share pages; every shared validation is a landing page for the next founder. Target CAC ~$80 [hypothesis].
- **Word of mouth from decision memos:** the product's output is inherently shareable — a founder who shows a "Stop" verdict with evidence to a co-founder recruits the next user.
- **Product Hunt / launch platforms:** Phase 2–3 spike channel, CAC ~$120 [hypothesis], detailed in `gtm-strategy.md`.
- **API marketplace (roadmap F-10, Y2+):** Enterprise/API distribution on the already-built white-label infrastructure.

## Block 4 — Customer Relationships

- **Self-serve onboarding:** signup → intake → first validation with no human in the loop. Activation metric: first validated decision memo within 7 days of signup (target 60% of signups [hypothesis]).
- **Freemium trial:** 3 free validations/month on the Free tier; the trial-paywall flow is already built and e2e-tested (`trial_claims`, paywall in `user_entitlements`).
- **Async AI support:** the 4-agent architecture (below) handles questions in-band; support scales with the product, not headcount.
- **Community (Phase 2+):** cohort communities via accelerator partners; public memo sharing (F-01) creates ambient community presence.

## Block 5 — Revenue Streams

All billing infrastructure is already built (migrations 20240101000010, 20261014000005, 20261016000000, 20261019000000: entitlements, subscription requests, team limits, white-label, public API OAuth). Revenue streams, prices canonical from `pricing-strategy.md` §3:

| Stream | Pricing | Status |
|---|---|---|
| **Freemium SaaS — Free** | $0, 3 validations/month, watermarked memos | live |
| **Freemium SaaS — Pro** | **$29/mo** (EGP 349/mo local), 20 validations/month | priced, pending PSP |
| **Freemium SaaS — Team** | **$99/mo** (EGP 1,149/mo local), 60 pooled validations, 5 seats | priced, pending PSP |
| **Accelerator Program bulk-seat licenses** | **$19/seat/mo, min 10 seats** | priced; Phase 1 motion |
| **Enterprise API** | custom from $499/mo + usage, on the built white-label infra (F-10) | future (Y2+) |

Monetization unit: per-validation metering inside the subscription (1.0 standard run / 0.5 teardown / 0.1 cache hit, per F-09). Overage $1.50/validation-unit, opt-in only [hypothesis]. Three-year revenue trajectory: Y1 **$108k ARR** (~$50k recognized), Y2 **$460.8k ARR** (~$250k), Y3 **$1,404,000 ARR** (~$900k) — derivation and cross-checks in `unit-economics.md` §7–8.

## Block 6 — Key Resources

- **Groq + Gemini AI pipeline:** Router (Groq `llama-3.3-70b`) → Planner (Gemini) → deterministic Executor → Verifier (Gemini), with `google_search` grounding always on for market claims.
- **Evidence-grading commitment ladder** (rungs 1–5: opinion → commitment) and the **Go gate enforced in code** — the core IP that makes the product a verdict engine, not a text generator.
- **PDPL compliance moat:** Egyptian Law 151/2020 + Decree 816/2025 posture — consent infrastructure already built (`leads.consent_text`, channel locked to email).
- **Arabic NLP tuning:** leading-question rejection in Arabic, AR/EN intake, MENA market grounding.
- **4-agent architecture** (`packages/context/types.ts`): validation-copilot, social-media, landing-page, hr-interview.
- **Built billing/entitlement/white-label DB layer** (Supabase migrations, above) — sales-ready without new infrastructure.
- **Founder's domain expertise:** two prior startups; the extract/ corpus (Business Model Canvas, Lean Startup, 10-slide pitching, Marketing for Startups) is embodied in the product's playbooks.

## Block 7 — Key Activities

- **AI agent maintenance and skill-playbook improvement** (the 9 capabilities: intake, assumption mapping, market research, ICP sizing, experiment design, survey guard, evidence analysis, decision memo, full trace).
- **Evidence-quality improvement:** golden-task evals, verifier calibration, commitment-ladder tuning.
- **Compliance monitoring:** PDPL consent flow, data-retention policy, DPO appointment (open item, `risk-register.md` GAP-RSK-03).
- **Customer success / activation:** driving the 7-day first-memo activation metric and week-4 retention >40% [target, `gtm-strategy.md`].
- **Incubator partnership development** (Phase 1 primary motion).

## Block 8 — Key Partnerships

- **Composio** (1,000+ integrations, already integrated) — the integrations surface for workflow reach.
- **Apollo** (ICP/prospect data, $99/mo) — powers ICP sizing and prospect research (research-only, never leads).
- **Google Gemini grounding** — cited market claims (every claim carries a URL).
- **Egyptian accelerator ecosystem:** ITIDA, AUC Venture Lab, Flat6Labs, Falak — distribution and bulk-seat revenue.
- **Exa** (search grounding, $49/mo) and infrastructure vendors Supabase, Vercel, Upstash, Railway — see cost structure and GAP-RSK-06.

## Block 9 — Cost Structure

Cost architecture is value-lean: **~$228/mo fixed infra + $0.35 COGS per validation**, total burn **~$1,800/mo [estimate]** — full derivation in `unit-economics.md` §1–3.

- Fixed: Supabase $25, Vercel $20, Upstash $10, Exa $49, Apollo $99, Railway $5, misc $20 → **~$228/mo** (provider list prices, verify day-of)
- Variable: LLM API spend within the **$0.50/task executor cap** (20 tool calls, 90s) → **$0.35 COGS per validation [estimate]**
- Gross margins: Pro 72%, Team 76%, blended 75%
- Break-even: **75 paid Pro-equivalents** ($1,800 / $24 contribution); plan to **80**
- Founder time (solo, pre-hire) — see key-man risk GAP-RSK-04

---

## The canvas as a living document

This canvas is the strategy layer, not decoration: every number above is a spine figure whose arithmetic lives in `unit-economics.md` and whose pricing rationale lives in `pricing-strategy.md` — pricing × users = revenue and revenue − COGS = gross profit are verified there for Y1/Y2/Y3 ($108k / $460.8k / $1,404,000 ARR at 75% blended GM). When any spine number moves (quarterly review, `pricing-strategy.md` §6), this canvas, the competitive analysis (`competitive-analysis.md`), the GTM plan (`gtm-strategy.md`), and the risk register (`risk-register.md`) must be updated in the same commit, because the segments feed the channels, the channels feed the CAC, and the CAC feeds the LTV:CAC of **7.7x** with **3.1-month payback** that justifies the whole model — LTV **$576** against blended CAC **≤$75**..

*End of Business Model Canvas. Cross-references: `pricing-strategy.md`, `unit-economics.md`, `competitive-analysis.md`, `gtm-strategy.md`, `risk-register.md`.*
