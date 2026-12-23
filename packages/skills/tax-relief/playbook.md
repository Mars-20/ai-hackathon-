# Smart Tax Relief Assistant — Skill Playbook v1.0

> Jurisdiction-aware tax computation, relief identification, and compliance calendar generation. All amounts are computed deterministically from T1-sourced rules — LLM never calculates tax figures.

---

## §1 When this skill is active

Trigger phrases (EN): `tax relief`, `tax exemption`, `VAT`, `corporate tax`, `tax calculation`, `tax compliance`, `tax filing`, `zakat`, `withholding tax`, `tax holiday`, `free zone tax`, `tax deductions`

Trigger phrases (AR): `إعفاء ضريبي`, `ضريبة القيمة المضافة`, `ضريبة الشركات`, `الزكاة`, `ضريبة الاستقطاع`, `إقرار ضريبي`, `تخفيض ضريبي`, `الامتثال الضريبي`, `منطقة حرة ضريبية`

---

## §2 Tool Call Sequence

### Path A — Tax Situation Assessment

1. `intake_tax_entity` — extract entity profile (jurisdiction, type, revenue, activities)
2. `lookup_tax_rules` — retrieve applicable rules (CIT, VAT, WHT, Zakat as relevant)
3. `identify_applicable_reliefs` — find eligible exemptions and deductions
4. `compute_tax_liability` — gross tax → net tax after deductions
5. `generate_compliance_calendar` — deadline tracker

### Path B — Document-Assisted Assessment

1. `parse_financial_document` — extract figures from uploaded income statement or tax return
2. Continue with Path A steps 2–5, using extracted figures

### Path C — Single Question (rate lookup)

1. `lookup_tax_rules` only — when user asks "What is the VAT rate in Egypt?"
2. Output the rate, source URL, and freshness — no computation needed

---

## §3 Tax Rate Data Contract

**All tax rates come from `TAX_RULES_DB` in `tax-relief.ts`** — this is the T1-sourced embedded database.

The LLM MUST NOT state a tax rate from memory. Every rate in the output MUST reference a `TaxRuleRecord` from the database with its `sourceUrl`.

If a jurisdiction or scenario is not in `TAX_RULES_DB` → output:
> `[INSUFFICIENT_EVIDENCE — no T1-sourced rule available for this jurisdiction/scenario. Consult a licensed tax advisor.]`

**Freshness gate:**
- `fresh` (≤ 2 years): cite normally
- `stale` (2–3 years): cite with "(verify currency — rate may have changed)"
- `expired` (> 3 years): do not apply; label as `[verify — rule may be outdated]`

---

## §4 Relief Confidence Levels

| Level | Meaning | Action |
|---|---|---|
| `confirmed` | T1 source + current fiscal year rule + explicit eligibility criteria met | Present as applicable |
| `likely` | T2 source OR eligibility partially met | Present with "likely applicable — verify with tax advisor" |
| `possible` | Indirect inference or T3 source | Present as "may apply — requires legal confirmation" |

**Never present a `possible` relief as "confirmed" savings.**

---

## §5 Amount Computation Rules

1. `compute_tax_liability` does ALL arithmetic
2. LLM never states: "your tax would be X" — it states: "the computed tax liability is X (see breakdown)"
3. Only calculate relief savings when the result includes a validated numeric `estimatedSavingsRate`; otherwise report the relief as a possibility with conditions and do not invent a savings amount.
4. All amounts include currency, fiscal year, and source reference

---

## §6 Jurisdiction-Specific Flags

**Egypt:**
- CIT advance payments are quarterly (Q1–Q3), with final settlement in April of following year
- Free zone 0% CIT requires ACTIVE GAFI license — verify annually
- Stamp duty applies to most commercial contracts — often missed
- PDPL compliance may affect withholding on digital service payments

**Saudi Arabia:**
- Zakat applies to Saudi/GCC shareholders; CIT to foreign shareholders on SAME entity
- Mixed ownership entities compute both Zakat and CIT proportionally
- RETT (Real Estate Transaction Tax) is 5% — separate from CIT
- VAT mandatory registration threshold: SAR 375,000 annual taxable supplies

**UAE:**
- Small Business Relief (revenue ≤ AED 3M) must be ELECTED in the CT return — not automatic
- Free Zone QFZP status requires substantial activity test — not just registration
- Intercompany transactions must be arm's-length (transfer pricing rules apply)
- No withholding tax in UAE — flag this as a benefit vs other jurisdictions

**Kuwait:**
- CIT only on foreign shareholder profits — Kuwaiti shareholders pay NLST (National Labour Support Tax) and Zakat instead
- No personal income tax
- No VAT (as of 2026) — may change, always check currency

---

## §7 Document Parsing Rules

`parse_financial_document` uses pattern matching — it extracts numbers, it does NOT interpret them.

If confidence is `"low"` (< 1 figure found):
- Do not proceed with tax computation
- Ask user to provide figures manually or upload a cleaner document
- Never fabricate or estimate missing financial figures

---

## §8 Output Format

```json
{
  "entityProfile": { "jurisdiction": "EG", "entityType": "llc", "fiscalYear": 2026 },
  "taxLiability": {
    "grossIncome": 5000000,
    "taxableIncome": 4200000,
    "grossTax": 945000,
    "netTax": 945000,
    "effectiveRate": 0.189,
    "currency": "EGP"
  },
  "applicableReliefs": [
    {
      "name": "Egypt R&D Deduction",
      "confidence": "likely",
      "estimatedSavings": 200000,
      "sourceUrl": "..."
    }
  ],
  "complianceCalendar": [
    { "task": "...", "dueDate": "2027-04-30", "priority": "critical" }
  ],
  "disclaimer": "This is a preliminary assessment. Tax figures should be verified by a licensed tax advisor before filing.",
  "computedAt": "ISO"
}
```

Language rule: `task` descriptions, disclaimer → in `lang` language. All keys, enums, amounts, URLs → machine-English.

---

## §9 Verifier Instructions

The Verifier checks:
- All tax rates reference a `TaxRuleRecord` with `sourceUrl`
- No rate from LLM memory (must come from `lookup_tax_rules` output)
- No `confirmed` relief without a T1 source
- Tax amounts match `compute_tax_liability` output exactly
- `expired` rules not applied to computations
- Disclaimer present on all outputs
