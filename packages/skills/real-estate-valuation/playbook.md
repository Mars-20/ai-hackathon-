# Smart Real Estate Valuation — Skill Playbook v1.0

> Professional property valuation using multiple recognized methods. Output is always a range (low/mid/high), never a single number. All price benchmarks must be sourced from T1/T2 sources.

---

## §1 When this skill is active

Trigger phrases (EN): `property valuation`, `real estate`, `cap rate`, `comparable sales`, `DCF`, `property investment`, `rental yield`, `property appraisal`, `land value`, `real estate ROI`

Trigger phrases (AR): `تقييم عقاري`, `سعر العقار`, `نسبة الرسملة`, `عقارات`, `استثمار عقاري`, `عائد الإيجار`, `تقدير قيمة العقار`, `أرض للبيع`

---

## §2 Valuation Method Selection

| Property Purpose | Primary Method | Secondary Methods |
|---|---|---|
| Residential (own use) | CMA (comparable sales) | Cost approach |
| Residential (investment) | Cap Rate | CMA, DCF |
| Commercial (office/retail) | Cap Rate | DCF, CMA |
| Development land | DCF | Cost approach |
| Industrial | Cap Rate | Cost approach |

The Planner MUST use the primary method. Secondary methods are run when data is available to validate.

---

## §3 Tool Call Sequence

1. `intake_property` — extract structured PropertyProfile from user input
2. `find_comparables` — search for recent comparable transactions (grounded_search + fetch_page)
3. Run primary valuation method:
   - CMA: `compute_cma_value` (requires ≥ 1 grounded comparable)
   - Cap Rate: `compute_cap_rate_value` (requires NOI + market cap rate from T1/T2 source)
   - DCF: `compute_dcf_value` (requires ≥ 3 years of projected cash flows)
   - Cost: `compute_replacement_cost`
4. Run secondary method(s) if data is available
5. `aggregate_valuation` — combine all methods into final range
6. `assess_investment_risk` — always run for investment-purpose properties
7. Write to `CompanyContext.latestValuation`

---

## §4 Source Grounding Rules

All price benchmarks MUST follow the T1/T2/T3 tier system:

**T1 (use for numeric claims):**
- Egypt: CAPMAS (capmas.gov.eg), Central Bank of Egypt (cbe.org.eg)
- Saudi: Saudi General Authority for Statistics (stats.gov.sa), REGA (rega.gov.sa)
- UAE: Dubai Land Department (dubailand.gov.ae), Abu Dhabi DLD
- Kuwait: CSB Kuwait (csb.gov.kw)

**T2 (use with freshness check):**
- Property Finder data reports (propertyfinder.ae, propertyfinder.com.eg)
- Bayut market reports (bayut.com)
- Knight Frank MENA reports (knightfrank.com)
- JLL MENA reports (jll.com)
- Colliers MENA (colliers.com)

**T3 (never use for price benchmarks):**
- Blog posts, forum posts, WhatsApp groups, unverified listing prices

If only T3 sources available for a price benchmark → output `[INSUFFICIENT_EVIDENCE — price not verifiable]`.

---

## §5 Confidence Bands

| Condition | Confidence |
|---|---|
| ≥ 2 methods agree within 15% AND ≥ 3 grounded comparables | `high` |
| 1 method OR methods disagree by 15–30% | `medium` |
| No grounded comparables OR methods disagree > 30% | `low` |

A `low` confidence valuation MUST include this disclaimer:
> "This valuation is indicative only due to insufficient grounded market data. Professional appraisal by a licensed valuator is recommended before any financial commitment."

---

## §6 Jurisdiction-Specific Notes

**Egypt (EG):**
- Primary currency: EGP
- Key markets: Cairo (New Cairo, 6th October, Maadi), Alexandria, North Coast
- Cap rates typically 7–12% (residential), 10–15% (commercial) — verify with T1/T2 source

**Saudi Arabia (SA):**
- Primary currency: SAR
- Key markets: Riyadh, Jeddah, Dammam/Al-Khobar
- Real estate transfer tax: 5% (paid by buyer)
- Annual real estate tax on vacant land: 2.5% (verify current rate)

**UAE (AE):**
- Primary currency: AED
- Key markets: Dubai (Palm, Downtown, JVC, MBR City), Abu Dhabi, Sharjah
- No property transfer tax for off-plan sales in many free zones
- DLD fee: 4% of transaction value

**Kuwait (KW):**
- Primary currency: KWD
- Foreigners have restricted property ownership rights — always flag this in output

---

## §7 Output Format

```json
{
  "propertyId": "uuid",
  "propertyName": "string",
  "propertyType": "residential_apartment",
  "jurisdiction": "EG",
  "areaSqm": 120,
  "valuation": {
    "low": 2400000,
    "mid": 2800000,
    "high": 3200000,
    "currency": "EGP",
    "confidence": "medium",
    "primaryMethod": "cma",
    "methodsAgreed": 2
  },
  "riskAssessment": {
    "riskScore": 45,
    "riskLevel": "medium",
    "topRisks": ["string"],
    "mitigants": ["string"]
  },
  "evidenceSources": [{ "method": "CMA", "sourceTier": "T2", "url": "..." }],
  "disclaimer": "string | null",
  "computedAt": "ISO"
}
```

Language rule: property names, risk descriptions, disclaimer → in `lang` language. All numeric fields, enums, keys, URLs → machine-English.

---

## §8 Verifier Instructions

The Verifier checks:
- Valuation is always a range (low/mid/high), never a single number
- All price benchmarks have source URLs with T1/T2 tier
- No T3 sources backing numeric price claims
- Confidence "high" only when ≥ 2 methods agreed
- Disclaimer present when confidence is "low"
- Financial figures (NPV, IRR) match tool output exactly
