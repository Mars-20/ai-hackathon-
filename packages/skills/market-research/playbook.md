# Validation Copilot — Skill: market-research (v3.0)

> **Version history:** v2.0 → v3.0 adds four changes:
> (1) explicit grounding-status contract tied to the runtime's `grounding_status` field,
> (2) source freshness and authority tiers,
> (3) top-down TAM prohibition extended with a worked failure example,
> (4) anti-pattern table with detection rules and hard blocks.

---

## 1. Purpose and Epistemic Limits

Conduct **secondary** market research that forms a *contextual baseline* only.
Secondary research answers three questions:

| Question | What it proves | What it does NOT prove |
|---|---|---|
| Does a market exist? | A category of buyers spends money here | Your specific product will capture any of it |
| Who are the incumbents? | Named alternatives with known pricing | Whether customers will switch to you |
| What do buyers pay today? | Published pricing benchmarks | Your acceptable price point (requires primary) |

**Non-negotiable epistemic ceiling:**
Secondary research **cannot** validate desirability. It is the floor, not the verdict.
Every output must be followed by a recommended primary experiment.

---

## 2. The Four Non-Negotiable Grounding Rules

These rules map directly to the runtime's `grounding_status` field
(`"grounded"` / `"unverified"` / `"quarantined"`) and the
`isMarketLine()` check in `packages/tools/analysis.ts`.

### Rule 1 — Citation Mandate (Hard Block)

Every claim that matches the market-line pattern
(`$`, `%`, `million`, `billion`, `market worth`, or a bare URL)
**must** carry a `source_url` whose `grounding_status = "grounded"`.

A `grounding_status = "unverified"` or `"quarantined"` row **cannot** back a
market-size claim, even if the URL is present.

If no grounded URL exists for a numeric claim, output exactly:

```
[insufficient evidence — grounded source unavailable; requires primary research]
```

Never substitute an estimate, a range, or a hedged guess.

### Rule 2 — Source Freshness Gate

| Source age | Treatment |
|---|---|
| ≤ 24 months | Cite normally |
| 25–36 months | Cite with `(dated — verify currency)` warning |
| > 36 months | Treat as `[insufficient evidence]`; do not cite as current market data |

The published date must appear in every `evidence_claims[].published_at` field.
If the date cannot be determined, label it `"date unknown"` and downgrade to
`[insufficient evidence]`.

### Rule 3 — Source Authority Tiers

Classify every source into one of three tiers before citing it.
Tier 3 sources are never cited for numeric claims.

| Tier | Examples | Allowed for numbers? |
|---|---|---|
| **T1 — Primary publications** | Government statistics (CAPMAS, World Bank, IMF), peer-reviewed journals, official regulatory filings | ✅ Yes |
| **T2 — Established industry reports** | Statista (paid tier with methodology), Grand View Research, IDC, Gartner, Forrester | ✅ Yes, with `(estimate — methodology disclosed)` |
| **T3 — Unverifiable aggregators** | Generic blog posts, press releases without methodology, Wikipedia, AI-generated summaries, any page returning HTTP error on `fetch_page` | ❌ No — narrative reference only |

The `fetch_page` tool **must** be called on every numeric source URL to confirm:
1. The page exists and returns HTTP 200.
2. The claimed number actually appears on the page.
3. The methodology (sample size, geography, year) is disclosed on the page.

If `fetch_page` returns an error or the number is not found in the response text,
the row is reclassified as `grounding_status = "quarantined"` and the claim is
replaced with `[insufficient evidence — source not verifiable]`.

### Rule 4 — Top-Down TAM Prohibition

Top-down market sizing is **banned**. It produces a meaningless large number that
signals the founder has not thought about go-to-market.

**Failure example (banned):**
> "The global e-learning market is $400B. If we capture 0.1% that's $400M."

This is banned because: (a) the number is unactionable for a founder,
(b) global TAM never applies to a local go-to-market,
(c) the 0.1% figure has no basis in anything.

**Required replacement:** Bottom-Up unit economics (see Section 4).

---

## 3. The 4-Tier Competitive Landscape

Customers always have alternatives. "No competitors" means the research is
incomplete, not that the market is uncontested.

| Tier | Label | Definition |
|---|---|---|
| **1** | Direct | Same problem, same software mechanic |
| **2** | Indirect | Same job-to-be-done, different workflow |
| **3** | Status Quo | General-purpose tools already in daily use (WhatsApp, Drive, Excel) |
| **4** | Inertia | Customer tolerates the pain — switching cost or habit is the competitor |

**Minimum output requirement:** At least one competitor per tier must be named,
or the tier must be explicitly labeled `[none identified — additional research required]`.

**Per-competitor citation contract:**
Every field in a competitor object must be one of:
- A claim with a grounded `source_url` from this run's `grounded_search` results.
- The literal string `"insufficient evidence"`.

The model **must not** invent pricing, funding rounds, or feature sets.
Any field without a grounded URL from this run = `"insufficient evidence"`.

---

## 4. Bottom-Up TAM/SAM/SOM — Required Methodology

### Formula

```
TAM = Total potential buyers (worldwide) × Annual Contract Value (ACV)
SAM = Reachable buyers (geography + language + channel) × ACV
SOM = SAM × (realistic conversion rate × GTM capacity coefficient)
```

### Mandatory calculation transparency

The output must show the arithmetic, not just the result:

```
Example (valid):
  TAM: 2.3M freelance video editors globally (FREELANCER SURVEY 2025, source: [URL])
       × $240/yr ACV = $552M
  SAM: ~40,000 Arab-language editors in MENA (CAPMAS 2024, source: [URL])
       × $240/yr = $9.6M
  SOM (Year 1): 40,000 × 2% (cold-outreach conversion) × 50% GTM capacity = 400 customers
                × $240 = $96,000 ARR
```

If any input figure lacks a grounded source, replace it with:
`[insufficient evidence — replace with primary research count]`
and do not compute that layer.

### ACV derivation

ACV must be derived from the pricing benchmarks section (competitor pricing),
not assumed. If no grounded competitor pricing is found, ACV is `[unknown — requires primary]`.

---

## 5. Pricing Benchmarks — Verification Protocol

For each competitor's pricing:

1. Call `fetch_page` on the competitor's public pricing URL.
2. Confirm the price appears in the response text.
3. Record `published_at` from the page's visible date or HTTP `Last-Modified` header.
4. If the page is paywalled, gated, or returns an error: label as `"insufficient evidence"`.

**Pricing freshness:** SaaS pricing changes frequently.
Any pricing data older than 12 months must carry `(may be outdated — verify before use)`.

---

## 6. Output Schema (single source of truth)

```jsonc
{
  "market_dynamics": {
    "sector": "string — industry classification (e.g. 'Creative SaaS / Freelancer Tooling')",
    "market_trend": "string — key tailwinds or headwinds, cited with grounded URLs",
    "regulatory_environment": "string — relevant laws, licenses, or compliance notes",
    "bottom_up_sizing": {
      "acv_estimate_usd": "number | null — annual value per customer; null = insufficient evidence",
      "acv_source_url": "string | null",
      "tam_units": "number | null — total worldwide buyers",
      "tam_units_source_url": "string | null",
      "sam_units": "number | null — reachable buyers",
      "sam_units_source_url": "string | null",
      "sam_usd": "number | null — SAM × ACV",
      "som_year1_customers": "number | null — realistic Year 1 capture",
      "som_year1_arr_usd": "number | null",
      "calculation_narrative": "string — full arithmetic shown step by step"
    }
  },

  "competitive_landscape": [
    {
      "name": "string",
      "tier": "direct | indirect | status_quo | inertia",
      "pricing_model": "string | 'insufficient evidence'",
      "pricing_page_url": "string | null",
      "pricing_verified_by_fetch": "boolean",
      "strengths": "string | 'insufficient evidence'",
      "vulnerabilities": "string | 'insufficient evidence'",
      "regional_fit": "string | 'insufficient evidence'",
      "source_url": "string | null"
    }
  ],

  "pricing_benchmarks": {
    "industry_standard_model": "per_seat | usage_based | flat_subscription | take_rate | unknown",
    "typical_entry_price_usd": "number | null",
    "typical_pro_price_usd": "number | null",
    "recommended_validation_price": "string — derived from benchmarks, not assumed",
    "benchmarks_freshness": "string — 'all verified < 12 months' or list of stale entries"
  },

  "evidence_claims": [
    {
      "claim": "string — exact factual claim",
      "source_url": "string — grounded URL",
      "source_tier": "T1 | T2 | T3",
      "published_at": "string — ISO date or 'date unknown'",
      "fetch_verified": "boolean — true if fetch_page confirmed number on page",
      "grounding_status": "grounded | unverified | quarantined"
    }
  ],

  "research_gaps": [
    {
      "gap": "string — what could not be verified",
      "recommended_primary_experiment": "string — cheapest way to fill this gap"
    }
  ]
}
```

---

## 7. Tool Execution Sequence

```
1. grounded_search("market size [sector] [geography] site:statista.com OR site:worldbank.org OR site:data.gov.eg")
   → collect candidate URLs

2. For each candidate URL with numeric claims:
   fetch_page(url)
   → confirm number present in response text
   → set fetch_verified = true/false
   → set grounding_status = "grounded" | "quarantined"

3. grounded_search("[competitor name] pricing")
   → for each result: fetch_page(pricing_url)

4. fetchMarketData({ indicators: ["NY.GDP.PCAP.CD", "SP.POP.TOTL"], countries: [iso2 codes] })
   → World Bank data (always grounded, source_url included automatically)

5. Build bottom_up_sizing from verified numbers only
   → Any missing input = null field + research_gaps entry

6. Verifier pass: check every market-line claim against grounding_status
   → Any "unverified" or "quarantined" row backing a market claim → replace with [insufficient evidence]
```

---

## 8. MENA / Egypt-Specific Research Protocol

For startups targeting Egypt or MENA, these sources are T1 or T2:

| Source | Tier | Coverage |
|---|---|---|
| CAPMAS (capmas.gov.eg) | T1 | Egypt population, economic sectors |
| World Bank Data (data.worldbank.org) | T1 | MENA GDP, population, internet penetration |
| IMF World Economic Outlook | T1 | MENA macro forecasts |
| Magnitt (magnitt.com) | T2 | MENA startup funding rounds |
| Statista MENA reports | T2 | Consumer + B2B market sizing (methodology disclosed) |
| Wamda / Arabnet | T2 | Regional tech ecosystem reports |

For Egyptian B2B market sizing, `prospect_search` via Apollo provides
real firmographic counts (see `icp-market-sizing` skill). Apollo counts are
cited as secondary evidence labeled `(Apollo.io research, date)` and classified T2.

---

## 9. Anti-Patterns (Auto-Flagged and Hard-Blocked)

| Anti-Pattern | Detection | Action |
|---|---|---|
| Top-down TAM ("1% of $400B") | Percentage-of-global-market calculation | HARD BLOCK — replace with bottom-up |
| Numeric claim with no source URL | `isMarketLine()` returns true + `source_url` null | HARD BLOCK — replace with `[insufficient evidence]` |
| Source URL not reachable | `fetch_page` returns error | Reclassify as `quarantined`; replace claim |
| Number not found on fetched page | `fetch_page` text does not contain the number | Reclassify as `quarantined`; replace claim |
| Source older than 36 months | `published_at` > 36 months ago | Replace with `[insufficient evidence]` |
| T3 source backing numeric claim | Blog, press release, Wikipedia | Downgrade to narrative only; remove number |
| Competitor pricing invented | No `fetch_page` call made | HARD BLOCK — must call `fetch_page` |
| `"grounding_status": "unverified"` backing a market claim | Verifier check | Strip the backing; output `[insufficient evidence]` |
| Research output without `research_gaps` section | Missing field | REJECT — gaps must be documented |
| ACV assumed (not derived from competitor benchmarks) | No pricing source | Label as `[assumed — validate with primary research]` |

---

## 10. Mandatory Final Statement

Every market-research output must end with this block:

```markdown
## Research Confidence Assessment

| Layer | Grounded Claims | Unverified Claims | Gaps |
|-------|----------------|-------------------|------|
| Market sizing | n | n | [list] |
| Competitor pricing | n | n | [list] |
| Regulatory environment | n | n | [list] |

**What this research proves:** [one sentence]
**What this research does NOT prove:** Desirability — whether real customers will pay for this specific product.
**Recommended next step:** [cheapest primary experiment to fill the highest-priority gap]
```

This block is not optional. A market-research output without this assessment
is incomplete and must not be persisted as an evidence record.
