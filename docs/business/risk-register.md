# Risk Register — AI-OS Validation Copilot

- **Status:** Approved for implementation (FEAT-002)
- **Date:** 2026-11-29
- **Owner:** Founder / Business Layer
- **Review cadence:** monthly.
- **Numeric spine:** figures copied verbatim from `pricing-strategy.md` §5 / `unit-economics.md`.

---

## 1. Risk register

| ID | Risk | Likelihood | Impact | Mitigation | Owner | Status |
|---|---|---|---|---|---|---|
| **GAP-RSK-01** | **Manual approval bottleneck** — paid conversion requires manual plan approval (subscription_requests); no PSP integrated. The funnel stalls at the last step and does not scale past ~100–200 users. | High | Critical | PSP integration (Paymob/Fawry for EGP, Kashier, Stripe for USD) funded in seed use-of-funds; residency via payment-method country (dual pricing EGP 349/1,149 + USD 29/99, per `pricing-strategy.md` §3.1); interim: same-day manual approval SLA and request-queue dashboard | Founder | Open — top operational priority |
| **GAP-RSK-02** | **LLM cost drift** — Gemini/Groq price changes push COGS above the $0.35/validation estimate and erode the 72–76% gross margins | Medium | High | Already built: **$0.50/task hard cap, 20-tool-call limit, 90s timeout, Groq fallback**; roadmap F-04 semantic cache (cache hits at 0.1 units) pushes blended margin toward the top of the 70–80% band; quarterly COGS review | Founder | Mitigations built; monitor monthly |
| **GAP-RSK-03** | **PDPL enforcement** — Egyptian Law 151/2020 + Decree 816/2025: **the 31 Oct 2026 grace deadline has passed**; operating without full compliance risks penalties and loss of the compliance moat | High | High | Already built: consent infrastructure (`leads.consent_text`, channel lock to email, consent-gate in `campaign` tool). Remaining: **DPO appointment + company registration checklist** — execute before scaling paid acquisition | Founder | Partially mitigated; compliance checklist in progress |
| **GAP-RSK-04** | **Single-founder key-man risk** — one founder holds all product, partnership, and compliance context; burnout or unavailability halts everything | High | High | Documentation-first (this docs/business layer + runbooks), roadmap transparency, **first hire funded in seed use-of-funds**; architecture already documented (README, `docs/future-development-roadmap.md`) so onboarding cost is low | Founder | Open — structural until first hire |
| **GAP-RSK-05** | **Competitor feature catch-up** — ChatGPT ships a structured "validation mode" with evidence gating, commoditizing the core differentiation | Medium | High | Defense: evidence-rigor depth (primary-evidence loop, commitment ladder, Go gate in code) + Arabic-first + PDPL moat (per `competitive-analysis.md` §4); accelerate incubator lock-in (Phase 1 GTM) and the F-06 outcome-calibration data moat | Founder | Open — monitored monthly |
| **GAP-RSK-06** | **Vendor dependency** — Apollo / Exa / Vercel / Upstash / Supabase price or policy changes hit the ~$228/mo fixed base or break capabilities | Medium | Medium | Fallback per vendor: Apollo → alternative prospect data (research-only usage, swappable); Exa → Gemini `google_search` grounding (already always-on); Vercel → self-host/alternative host (Next.js portable); Upstash → any Redis; Supabase → Postgres export (standard SQL, `docs/supabase-schema.sql`) | Founder | Contingencies documented |
| **GAP-RSK-07** | **EGP/USD FX risk on pricing** — EGP devaluation widens the PPP gap: EGP 349/1,149 local prices lose USD value; sharp moves make dual pricing stale or abusive | High | Medium | Dual pricing EGP-local + USD-international (EGP 349 Pro / 1,149 Team local, $29 / $99 international, per `pricing-strategy.md` §3.1); quarterly FX review of EGP price point; USD price and unit economics ($29 → LTV $576, payback 3.1 months) anchored to USD so FX moves hit only the local-wedge margin | Founder | Managed via quarterly review |

## 2. Assumptions sub-register

This mirrors the product's own assumption-mapping methodology (risk-ranked, each assumption with a kill criterion — the same discipline the product imposes on users):

| # | Assumption | Evidence today | Kill criterion (what falsifies it) |
|---|---|---|---|
| A1 | **Founders will pay for validation** — the consultant alternative ($2,000–$10,000 / 4–8 weeks [estimate]) implies willingness-to-pay at $29–$99/mo | Founder's two-startup lived experience (extract/ corpus = customer discovery); pricing benchmarked against MENA SaaS (`pricing-strategy.md` §2) | <2% free→paid conversion across two consecutive quarters post-PSP, or incubators refuse $19/seat bulk pricing across 5 programs |
| A2 | **Arabic-first matters** — MENA founders select on Arabic UX + local pricing, not just capability | EGP dual-pricing decision; Arabic survey-guard/intake shipped in code | A/B (or channel data) shows Arabic localization does not move activation or conversion; then deprioritize AR features and re-price |
| A3 | **Manual approval does not scale** — the current subscription_requests flow caps growth at ~100–200 paying users | GAP-RSK-01; funnel step 6 (plan request → paid) is human-mediated | It scales past 200 paid users with same-day SLA — then PSP urgency drops (unlikely; treat as confirmed operational debt) |
| A4 | 4% monthly churn (24-month lifespan) — underpins LTV $576 | **[hypothesis — no billing cohort yet]**, flagged as the #1 number to replace (`unit-economics.md` §9) | Measured churn >8%/mo → LTV halves to ~$288; against blended CAC **$75**, LTV:CAC drops to ~3.8x (still >3x, but no headroom) → retention intervention before growth spend; Y3 ARR $1,404,000 becomes unreachable |

## 3. Funding dependency

The mitigations for GAP-RSK-01 (PSP integration), GAP-RSK-04 (first hire), and GAP-RSK-03 (DPO appointment) are all funded by the **$350k seed round** outlined in `pitch-deck-outline.md` Slide 9–10. The risk register assumes this round closes; if it does not, re-prioritise:
1. PSP self-funded (Paymob/Fawry free-tier integration, ~$0 direct cost, 2-week engineering sprint).
2. Defer first hire; founder operates solo past the M4 target.
3. DPO appointment via shared-service provider (cheapest compliance option).

Runway at current burn (~$1,800/mo) without the seed: **~16 months on a minimal infra-only basis** — sufficient to reach break-even at 75–80 paid users before needing external capital, if PSP is integrated within 60 days.

## 4. Review process

- **Monthly:** likelihood/impact re-score, status update, new risks added, closed risks archived with resolution note.
- **Trigger-based:** any spine-number change (quarterly pricing review, `pricing-strategy.md` §6) forces a same-commit pass over GAP-RSK-02, -06, -07.
- **Escalation:** any risk moving to Critical/High impact gets a mitigation owner and date at the next weekly founder review.

---

*End of risk register. Cross-references: `gtm-strategy.md` (GAP-RSK-01 funnel dependency, GAP-RSK-07 pricing), `competitive-analysis.md` (GAP-RSK-05 moat analysis), `unit-economics.md` (GAP-RSK-02 COGS, GAP-RSK-06 fixed costs, A4 churn), `pricing-strategy.md` (dual EGP/USD pricing).*
