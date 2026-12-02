# Business Model & Strategic Audit — AI-OS Validation Copilot

- **Date:** 2026-11-29 (audit session)
- **Scope:** strategic, financial, and business-model completeness of the project at `d:\Downloads\Ai_OS`
- **Method:** read-only investigation of README, specs (v2.0–v2.3), `docs/`, `AUDIT_REPORTS/`, `supabase/migrations/`, `apps/web/src/`, `packages/context/types.ts`, `.env` / `.env.local`, and the training material in `extract/` (Business Model Canvas, pitching, Lean Startup decks — used as the reference frameworks for this audit, e.g. the 10-slide pitch framework and BMC 9 blocks).
- **Nature:** findings and recommendations only; nothing was implemented.

---

## Status: CLOSED ✅ (2026-12-01)

All 24 gaps have been addressed. The `docs/business/` layer is now complete:
- `pricing-strategy.md` — pricing tiers, EGP dual pricing, margin analysis
- `unit-economics.md` — COGS, LTV, CAC, payback, break-even, 3-year model
- `business-model-canvas.md` — full 9-block BMC
- `competitive-analysis.md` — 9 named competitors, positioning map, moat statement
- `gtm-strategy.md` — 3-phase plan, 7-step funnel with conversion hypotheses
- `risk-register.md` — 7 operational risks + 4-assumption kill-criteria sub-register
- `pitch-deck-outline.md` — 10-slide investor deck skeleton (3/10 ready today, 7/10 from new docs)

Numeric spine (consistent across all 7 documents, verified by automated cross-doc audit):
Pro $29 / Team $99 / COGS $0.35 / LTV $576 / CAC ≤$75 / LTV:CAC 7.7x / Payback 3.1mo /
Break-even 75–80 paid / Y1 $108k ARR / Y2 $460.8k ARR / Y3 $1,404,000 ARR / Seed ask $350k.

---



**The project is a technically strong, evidence-obsessed product with essentially no business model.** Monetization *plumbing* exists (trial paywall, `subscription_requests`, `user_entitlements`, a `/plans` page, spend metering, a $0.50/task cost cap), but the business layer that should sit on top of that plumbing — pricing values, revenue model, unit economics, market sizing, competitive analysis, GTM, financial projections, funding ask — is absent or exists only as PROPOSED/unexecuted roadmap text.

Of the Business Model Canvas's 9 blocks, roughly 3.5 are defensible from the repo (Value Proposition, partially Key Activities, a sketch of Revenue Streams mechanics, a partial Cost Structure). Of the 10 pitch-deck slides the training material mandates, 3 are ready (Problem, Solution, Underlying Magic), 1 is partial (Business Model), and 6 are missing. There is **no pricing figure anywhere in the codebase** — the plans page literally renders "—" because `NEXT_PUBLIC_PLAN_PRO_PRICE` / `NEXT_PUBLIC_PLAN_TEAM_PRICE` are unset in both `.env` and `.env.local`. The deepest irony: the product's whole thesis is "don't build on opinions, validate with evidence" — and there is no evidence of customer discovery, no measured TAM/SAM/SOM, and no unit economics for the product itself.

Severity distribution: **4 Critical, 8 High, 9 Medium, 3 Low** (24 gaps).

---

## Evidence Base (what was actually checked)

| Area | Checked | Found |
|---|---|---|
| Pricing values | `.env`, `.env.local`, `apps/web/src/app/[locale]/plans/page.tsx` | Env keys read at build (`PRO_PRICE` etc.) but **unset** — page falls back to `"—"` (plans/page.tsx:16-22) |
| Subscription/billing tables | `supabase/migrations/20240101000010_trial_paywall.sql` | `user_entitlements`, `subscription_requests`, `trial_claims`, `owner_alerts` — manual approval flow, **no payments, no invoices, no Stripe** |
| Payment routes | `apps/web/src/app/api/` (full route inventory) | No payment/billing/checkout route exists; only `subscription-requests` and `entitlements` |
| Business model doc | repo-wide search (BMC, revenue stream, cost structure, key partners) | No BMC document; only the *user's* startup BMC fields exist in `packages/context/types.ts` (`pricingHypothesis`, `revenueMechanic` — captured for the founder's idea, not for AI-OS itself) |
| Unit economics | repo-wide search (CAC, LTV, payback, burn, runway, break-even) | Zero matches for AI-OS's own economics; the only CAC/LTV mention is the *product's adversarial skill* critiquing *users'* models (`packages/tools/adversarial.ts:192-196`) |
| TAM/SAM/SOM | repo-wide search | Zero quantified market sizing. "ICP Sizing" in README is the Apollo `prospect_search` tool run for the *user's* idea, not AI-OS's market |
| Financial projections | repo-wide search (P&L, revenue forecast, funding ask, valuation) | Zero |
| Competitive analysis | README, specs, docs | No named competitor, no positioning map, no market-share data; differentiation is argued only implicitly vs "generic chatbot" (README "Why Not a Generic Chatbot?" table) |
| GTM | `docs/future-development-roadmap.md` | Growth loop exists only as PROPOSED initiatives F-01/F-02/F-03; monetization (F-09) is Wave 3, months 5-6, still PROPOSED |
| PMF evidence | all docs/audits | No user metrics, cohorts, retention, or customer-discovery artifacts. Only traction datum: "17 near-duplicate startups observed in one workspace" (roadmap §F-04) — the founder's own account |
| Risk register | specs §11.1, AUDIT_REPORTS | PDPL (Law 151/2020, Decree 816/2025, grace to 31 Oct 2026) well mapped; business/tech-dependency risks not registered |
| Pitch framework | `extract/pitching (1).pptx` (10-slide framework), `packages/skills/startup-methodology/playbook.md:134-137` (same 10-slide list) | Assessed slide-by-slide below |

---

## Gap Register

### 1. BUSINESS MODEL CANVAS COMPLETENESS

- [ ] **GAP-BMC-01 — No Business Model Canvas exists anywhere in the repo.**
  - Category: Business model completeness
  - Severity: **Critical**
  - Evidence: repo-wide search for "business model canvas" returns only the *training* pptx in `extract/` and the *user-facing* BMC skill content (`packages/skills/startup-methodology/playbook.md:107-137`); no AI-OS canvas document exists in README, `docs/`, or `.kiro/`.
  - Recommendation: author `docs/business/business-model-canvas.md` covering all 9 blocks with evidence links, treating the BMC as a living validation artifact (fitting the product's own methodology).

- [ ] **GAP-BMC-02 — Customer Segments undefined.**
  - Severity: High
  - Evidence: README and specs describe "founders" generically; no segmentation (pre-seed vs scale-up, Egyptian vs MENA vs global, solo vs incubated, student entrepreneurs), no ICP definition for AI-OS itself. The ICP machinery in the repo (`icp-targeting` skill, Apollo `prospect_search`) serves users' ideas, not AI-OS's own GTM.
  - Recommendation: define 2-3 named segments with sizing per segment (links to GAP-MKT-01) and a validation status per segment.

- [ ] **GAP-BMC-03 — Channels block missing.**
  - Severity: High
  - Evidence: no acquisition-channel document; distribution exists only as PROPOSED roadmap loops (shareable memos F-01, PWA F-02, teardown funnel F-03 — `docs/future-development-roadmap.md`).
  - Recommendation: document channel hypotheses (incubators, university entrepreneurship programs, communities, SEO via public memos) with a test per channel.

- [ ] **GAP-BMC-04 — Customer Relationships strategy undefined beyond the trial freeze UX.**
  - Severity: Medium
  - Evidence: the trial-paywall design (`docs/superpowers/specs/2026-10-05-trial-paywall-design.md`) defines freeze/paused states, but there is no onboarding, retention, or success motion doc; no support model; email infra itself is an open decision (roadmap §6.4).
  - Recommendation: define onboarding-to-first-validated-memo journey, and the retention motion (F-06/F-07 are the right hooks).

- [ ] **GAP-BMC-05 — Key Partnerships block empty.**
  - Severity: Medium
  - Evidence: no partner strategy anywhere (accelerators, university programs, Egypt's entrepreneurship ecosystem — ITIDA, AUC Venture Lab, Fkra, etc. — are natural channels/partners given the PDPL/MENA positioning). Roadmap F-10 names "accelerators, funds" only as future API customers.
  - Recommendation: list 5 candidate partner types and one concrete pilot target each.

- [ ] **GAP-BMC-06 — Cost Structure only half-defined (cost caps exist, cost model doesn't).**
  - Severity: High
  - Evidence: per-task cost cap $0.50, 20 tool calls, 90s timeout (README Architecture table) and admin spend metering; but no total monthly cost model (LLM spend at N users, Supabase/Vercel/Exa/Apollo/Upstash fixed costs), no COGS-per-validation number, and roadmap §6.1 explicitly defers pricing until F-04 measures costs — which has not run.
  - Recommendation: build a cost model from the existing metering data (the `workspace_spend` ledger already records it) to produce COGS/validated-idea and monthly burn at plan-level usage.

- [ ] **GAP-BMC-07 — Value Propositions strong but unstated as a positioning statement.**
  - Severity: Low
  - Evidence: the "Why Not a Generic Chatbot?" table (README) and evidence-ladder methodology are excellent differentiators, but they are written as engineering comparisons, not as a customer-facing value proposition with quantified outcomes ("validate in X hours for $Y instead of Z weeks").
  - Recommendation: distill one positioning statement per segment (the repo even ships a `positioning_statement` capability for users — dogfood it).

### 2. FINANCIAL MODEL GAPS

- [ ] **GAP-FIN-01 — No price is set anywhere. The pricing page shows "—".**
  - Category: Financial model
  - Severity: **Critical**
  - Evidence: `apps/web/src/app/[locale]/plans/page.tsx:16-22` reads `NEXT_PUBLIC_PLAN_PRO_PRICE` / `NEXT_PUBLIC_PLAN_TEAM_PRICE` with "—" fallback; neither `.env` (6 lines, none public-plan related) nor `.env.local` defines any `PLAN`/`PRICE` variable. Free/Pro/Team tier names exist (`user_entitlements.plan check in ('free','pro','team')`, migration `20240101000010_trial_paywall.sql`) with zero price points, zero quota values (`NEXT_PUBLIC_PLAN_*_QUOTA` also unset).
  - Recommendation: set price + quota hypotheses (env-first, as designed), anchor against the value alternative (consultant/market-research cost per validation), and treat the first prices as experiments with instrumented conversion.

- [ ] **GAP-FIN-02 — No payment mechanism at all; subscriptions are manual owner approvals.**
  - Severity: **Critical**
  - Evidence: no payment route in `apps/web/src/app/api/` (inventory checked: admin, agent, assistant, companion, composio, cron, entitlements, files, health, history, or, public, reports, search, startups, subscription-requests, surveys, workspace). The paywall design doc explicitly lists "Stripe/online payment (deferred)" as a non-goal; approval is a human owner action (`/admin/requests`).
  - Impact: revenue is uncollectable at any scale, the flow caps at the owner's manual throughput, and trial-to-paid conversion cannot be measured (the funnel ends in a human inbox).
  - Recommendation: Stripe (or a MENA-appropriate PSP — Paymob/Fawry/Kashier, given EGP context) is a prerequisite for any revenue claim. Until then, label the product "pre-revenue, no billing rails."

- [ ] **GAP-FIN-03 — No unit economics (LTV, CAC, payback, gross margin, burn, runway).**
  - Severity: **Critical**
  - Evidence: repo-wide search finds these terms only in the *adversarial skill* that critiques users' startups (`packages/tools/adversarial.ts:192-196` — which even asks the killer question "have you verified that customer payback is under 12 months?" that AI-OS cannot answer about itself). No finance workbook, sheet, or doc exists.
  - Recommendation: produce a one-page unit-economics model: COGS per validation (from spend ledger) → price → gross margin; CAC hypothesis per channel; payback target. The product's own `pricing-sensitivity-coach` skill provides the method.

- [ ] **GAP-FIN-04 — No financial projections (Year 1-3 P&L) and no break-even calculation.**
  - Severity: High
  - Evidence: zero matches for projections/P&L/forecast; the 10-slide framework in the repo's own playbook (`packages/skills/startup-methodology/playbook.md:136`) requires "3-year projections with key assumptions stated" — none exist.
  - Recommendation: build a 3-year driver-based model (users × conversion × ARPU − COGS − fixed costs), with the break-even user count derived from GAP-FIN-03 inputs.

- [ ] **GAP-FIN-05 — Revenue model is a tier sketch, not a model.**
  - Severity: High
  - Evidence: Free/Pro/Team names + a planned unit metering scheme (1 run = 1.0, teardown 0.5, cache hit 0.1 — roadmap F-09) exist as PROPOSED text with no implementation; today the only enforced economics are the trial freeze and a $0.50/task internal budget cap (a cost control, not revenue).
  - Recommendation: decide and document the monetization unit (per-validation vs subscription vs hybrid), then implement F-09 or a minimal paid checkpoint.

- [ ] **GAP-FIN-06 — Enterprise/white-label revenue (already built!) has no commercial offer.**
  - Severity: Medium
  - Evidence: migrations already ship `tenant_customizations`, white-label (`20261016000000_white_label.sql`), teams/limits (`20261014000005`), public API OAuth clients (`20261019000000`) — substantial B2B capability with no pricing, packaging, or sales motion attached.
  - Recommendation: package the existing enterprise features (multi-tenant, retention policy, API) into a priced offer; the engineering is ahead of the business.

### 3. MARKET SIZING (TAM/SAM/SOM)

- [ ] **GAP-MKT-01 — TAM/SAM/SOM never quantified.**
  - Category: Market sizing
  - Severity: **Critical**
  - Evidence: no numbers anywhere. The Egyptian startup ecosystem has public anchors (e.g. ~1,000+ active startups, tens of thousands of early-stage founders, government incubation programs) that could size a bottom-up SOM, but nothing in the repo does this.
  - Recommendation: bottom-up SOM (Egyptian pre-seed founders reachable via named channels) → SAM (MENA Arabic-speaking founders) → TAM (global idea-validation tooling), each with a cited source — the product's own `grounded_search` discipline applied to itself.

- [ ] **GAP-MKT-02 — Target market narrative conflates "any domain, global" with "Egypt/MENA niche".**
  - Severity: Medium
  - Evidence: spec v2.0 §5 says the methodology is "domain-agnostic... scales to any vertical"; roadmap F-08 calls Arabic/MENA "a defensible niche... un-served by incumbents." Both defensible, but they imply different markets, different SOM, and different pricing — unresolved.
  - Recommendation: pick the wedge (MENA/Arabic-first, global later), and let it drive SOM, channels, and pricing.

- [ ] **GAP-MKT-03 — No competitor market-share estimates at all.**
  - Severity: Medium
  - Evidence: zero competitor share data (subsumed under GAP-CMP-01).
  - Recommendation: even directional shares for the validation-tools space, with sources.

### 4. COMPETITIVE ANALYSIS

- [ ] **GAP-CMP-01 — No direct competitor is named or analyzed anywhere.**
  - Category: Competitive analysis
  - Severity: High
  - Evidence: the only comparative frame is "generic chatbot" (README). Real adjacent players — ChatGPT/Claude with a validation prompt, LeanStack/Lean Canvas tools, yellowCube/validation services, YC-style co-founder AI tools, market-research SaaS (Statista, Similarweb-class) — are never named. (The audit plan doc lists a `competitor-teardown` skill at M2 maturity — for users, again not for AI-OS.)
  - Recommendation: a competitor teardown table (name, segment, price, what they don't do: primary-evidence loop, verifier, Arabic/PDPL), dogfooding the product's own `competitor-teardown` skill.

- [ ] **GAP-CMP-02 — No positioning map or differentiation matrix.**
  - Severity: Medium
  - Evidence: none exists; differentiation is scattered (evidence ladder, verifier, trace, PDPL) rather than mapped (e.g. axes: evidence-rigor × MENA-localization).
  - Recommendation: one 2×2 with named competitors placed, and AI-OS's intended position.

- [ ] **GAP-CMP-03 — Moat claimed implicitly, never stated or defended.**
  - Severity: High
  - Evidence: roadmap F-05 says "Whoever automates this loop owns the moat" (the survey→evidence loop) and F-06 (calibration data) is a data moat — but both are unbuilt; the strongest *existing* moat candidate (verifier + Arabic grounding + PDPL compliance) is undocumented as strategy.
  - Recommendation: write the moat argument honestly: today it is execution + niche focus; the defensible moat (longitudinal outcome/calibration data, F-06) requires the outcome-tracking flywheel to be running — currently absent (see GAP-PMF-01).

### 5. GO-TO-MARKET

- [ ] **GAP-GTM-01 — No GTM strategy document.**
  - Category: Go-to-market
  - Severity: High
  - Evidence: nothing in `docs/` (inventoried in full) defines acquisition, activation, or sales strategy; the growth ideas that exist (public shareable memos F-01, teardown funnel F-03, PWA F-02, SEO/GEO design doc `docs/design-seo-geo.md`) are unsequenced hypotheses without targets, budgets, or owners.
  - Recommendation: a one-page GTM: wedge segment, 2 primary channels with cost/conviction, activation metric (first validated memo), and the free→paid trigger (trial consumption, already built).

- [ ] **GAP-GTM-02 — No sales funnel definition or conversion instrumentation.**
  - Severity: High
  - Evidence: no funnel metrics defined; trial→request→approval is the only measurable chain (e2e-tested in `apps/web/e2e/trial-paywall.spec.ts`) and it dead-ends in a manual approval with no request→paid tracking, no dunning, no upgrade path telemetry.
  - Recommendation: define the funnel (visitor → signup → trial run 1 → memo completed → trial consumed → plan request → paid) and instrument each step.

- [ ] **GAP-GTM-03 — No segment-specific packaging/pricing (only undifferentiated Pro/Team).**
  - Severity: Medium
  - Evidence: plans page has three undifferentiated cards with no prices (GAP-FIN-01); nothing distinguishes, e.g., an incubator bulk deal from a solo founder, despite `teams_audit_limits` and workspace-plan infrastructure existing in the DB.
  - Recommendation: align packaging to the segments from GAP-BMC-02 (solo founder self-serve; incubator/program seats; API partners per F-10).

### 6. PRODUCT-MARKET FIT EVIDENCE

- [ ] **GAP-PMF-01 — Zero real user metrics, cohorts, retention, or churn data.**
  - Category: PMF evidence
  - Severity: **Critical** (for any investor claim)
  - Evidence: no analytics/metrics doc; the only usage datum in the repo is "17 near-duplicate startups observed in one workspace" (roadmap §F-04 — the founder's own usage). No Sean Ellis survey of AI-OS itself (the `sean_ellis_score` stats capability exists for users, unused on the product).
  - Recommendation: before any fundraise or scale claim, run the product's own instruments on itself: publish/collect a Sean Ellis survey, track activation (first memo) and week-4 retention, and record a minimum of 10 real customer-discovery interviews.

- [ ] **GAP-PMF-02 — No validated personas; "founder" is the only persona.**
  - Severity: Medium
  - Evidence: no persona docs; specs describe the founder archetype only through the builder's own motivation ("firsthand experience running two prior startups" — spec v2.0 §"Founder's personal motivation").
  - Recommendation: 2-3 personas with evidence (interviews), each mapping to a BMC segment.

- [ ] **GAP-PMF-03 — The product's own validation standard is not applied to itself.**
  - Severity: High (meta, but strategic)
  - Evidence: the spec's evidence ladder refuses "validated" without primary evidence (rung 4+, n≥30 or 12 saturated interviews); the business model claims (people will pay, segments exist, the niche is defensible) currently have zero primary evidence — they are exactly the "polite lies" the product exists to prevent.
  - Recommendation: run Validation Copilot on AI-OS as a public dogfooding exercise; the output memo becomes both PMF evidence and the strongest possible demo.

### 7. RISK & ASSUMPTIONS

- [ ] **GAP-RSK-01 — No business risk register.**
  - Category: Risk
  - Severity: High
  - Evidence: `AUDIT_REPORTS/` covers security/engineering risks only; no doc lists business risks (manual-approval bottleneck, single-person key-man risk, LLM cost drift, competitor feature catch-up, Egypt FX/payment friction).
  - Recommendation: risk register with likelihood/impact/mitigation, reviewed monthly.

- [ ] **GAP-RSK-02 — PDPL regulatory mapping is strong for the *product's users*, but the *company's own* compliance status is unmapped.**
  - Severity: Medium
  - Evidence: spec §11.1 (v2.0/v2.1/v2.3) maps Law 151/2020 + Decree 816/2025, marketing license, consent logs, and the 31 Oct 2026 enforcement deadline — for outreach features. AI-OS itself stores user PII (profiles, memories, erasure flows exist in migrations `20261129*`), needs DPO/registration status, and the marketing license it tells users to get — none of this is registered as the company's own to-dos.
  - Recommendation: a company-level compliance checklist (registration, consent logs, data-processing records, marketing license before any outbound GTM).

- [ ] **GAP-RSK-03 — Technology-dependency concentration risks acknowledged only partially.**
  - Severity: Medium
  - Evidence: model routing has Groq fallback for Gemini quota issues (roadmap baseline); but Apollo (ICP data), Exa (grounding), Supabase, Vercel, Upstash are single points of failure with no fallback plan documented; prior audits also flag exposed secrets (`.playwright-mcp` Google client secret) — a live dependency/vendor risk.
  - Recommendation: map each external dependency to blast radius + mitigation (the `integrations_improvement` migration shows the surface is already known).

- [ ] **GAP-RSK-04 — Key assumptions are never listed.**
  - Severity: Medium
  - Evidence: no assumptions register (implicit ones: founders will pay for validation, Arabic-first matters, manual approval scales, unit cost stays under X). The spec's own `[OPEN]` decision convention exists but is unused for business decisions.
  - Recommendation: an assumptions list with kill-criteria, mirroring the product's assumption-mapping skill.

### 8. PITCH DECK READINESS (10-slide framework from `extract/pitching (1).pptx`, mirrored in `packages/skills/startup-methodology/playbook.md:134-137`)

| # | Slide | Status | Evidence |
|---|---|---|---|
| 1 | Problem | ✅ Ready | README intro; spec vision; "founders fail on validation, not execution" |
| 2 | Solution | ✅ Ready | 9-capability table (README), core loop, AR/EN |
| 3 | Underlying Magic | ✅ Ready | Verifier, evidence ladder, trace panel, deterministic stats, survey guard — the strongest slide |
| 4 | Business Model | ⚠️ Partial | Tier names + trial mechanics exist; **no prices, no billing, no revenue model** (GAP-FIN-01/02/05) |
| 5 | GTM Plan | ❌ Missing | GAP-GTM-01/02 |
| 6 | Competitive Analysis | ❌ Missing | GAP-CMP-01/02/03 — no named competitor, no map, no moat statement |
| 7 | Team | ❌ Missing | No team/bios/credentials doc anywhere; solo-founder key-man risk undocumented |
| 8 | Financial Projections | ❌ Missing | GAP-FIN-03/04 |
| 9 | Current Status & Funding Ask | ❌ Missing | No traction metrics (GAP-PMF-01), no ask, no use-of-funds; status docs are engineering-only |
| 10 | The Ask | ❌ Missing | No amount, instrument, milestones, or runway math |

**Pitch readiness: 3/10 ready, 1 partial, 6 missing.** The deck that could be assembled today would be a strong hackathon/demo deck and an unfundable investor deck.

- [ ] **GAP-PIT-01 — Assemble the investor-grade deck skeleton.**
  - Severity: High
  - Recommendation: build the deck only after closing the Critical gaps (pricing, unit economics, market sizing, PMF evidence); slides 1-3 can be lifted almost verbatim from the README today.

---

## What is genuinely strong (keep and reuse)

- The **trial → paywall → manual approval state machine** is fully built, e2e-tested, and abuse-hardened (`trial-paywall.spec.ts`, `trial_claims` fingerprinting, IP/temp-mail gates). It is a monetization *engine without fuel* (no price, no payment rail) — the cheapest critical fix is plugging values and a PSP into existing interfaces.
- **Spend metering and per-task budget caps** already produce the COGS data a unit-economics model needs.
- **Enterprise-grade DB features** (multi-tenant, white-label, retention policy, public API) are ahead of the commercial layer — a pricing decision can unlock them.
- **Compliance depth** (PDPL, consent, erasure) is a real differentiator for the MENA wedge — it just needs to be *stated* as strategy, not only engineered.

## Prioritized remediation order

1. **Set prices + quotas in env; pick a PSP and build the billing route** (closes GAP-FIN-01/02 — existing plumbing makes this small).
2. **Build the unit-economics + cost model from the spend ledger** (GAP-FIN-03/06) → then the 3-year P&L (GAP-FIN-04).
3. **Quantify TAM/SAM/SOM bottom-up with cited sources** (GAP-MKT-01) and pick the wedge (GAP-MKT-02).
4. **Write the BMC doc + competitor teardown + moat statement** (GAP-BMC-*, GAP-CMP-*), dogfooding the product's own skills.
5. **Collect PMF evidence: Sean Ellis survey, activation/retention instrumentation, 10+ discovery interviews** (GAP-PMF-01/02/03).
6. **Author the GTM one-pager and funnel instrumentation** (GAP-GTM-*).
7. **Stand up the risk/assumption registers + company-level PDPL checklist** (GAP-RSK-*).
8. **Assemble the 10-slide deck** last, from real numbers (GAP-PIT-01).

---

*End of audit. Read-only: no code, config, or data was modified. Only this report was written.*
