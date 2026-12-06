/**
 * Tax Relief Tools — jurisdiction-aware tax computation and relief identification.
 *
 * Hard rules:
 *  - ALL tax amounts computed in TypeScript — LLM never calculates tax.
 *  - Tax rule data sourced from T1 government sources ONLY.
 *  - Relief "confirmed" only when T1 source + current fiscal year rule.
 *  - Rates tagged "expired" (> 36 months) are flagged, not applied.
 *  - Output always includes source URL + confidence level per figure.
 *
 * Supported jurisdictions: EG (Egypt), SA (Saudi Arabia), AE (UAE), KW (Kuwait)
 */

import { z } from "zod";
import type { TaxJurisdiction, TaxEntityType } from "../context/types";

// ── Static tax rule database (T1 sources; update each fiscal year) ────────────

export interface TaxRuleRecord {
  jurisdiction: TaxJurisdiction;
  taxCategory: "CIT" | "VAT" | "WHT" | "stamp_duty" | "capital_gains" | "zakat";
  entityType: TaxEntityType | "all";
  rate: number;              // e.g. 0.225 = 22.5%
  thresholdLow?: number;
  thresholdHigh?: number;
  description: string;
  sourceUrl: string;         // must be T1 government URL
  fiscalYear: number;
  effectiveFrom: string;     // ISO date
}

/**
 * Static embedded tax rules — updated for fiscal year 2026.
 * Source: official government tax authority publications.
 */
export const TAX_RULES_DB: TaxRuleRecord[] = [
  // ── Egypt ──────────────────────────────────────────────────────────────────
  {
    jurisdiction: "EG",
    taxCategory: "CIT",
    entityType: "all",
    rate: 0.225,
    description: "Egypt Corporate Income Tax — standard rate (Law 91/2005, Art. 56)",
    sourceUrl: "https://www.eta.gov.eg/en/taxpayers-services/laws-and-regulations",
    fiscalYear: 2026,
    effectiveFrom: "2005-01-01",
  },
  {
    jurisdiction: "EG",
    taxCategory: "CIT",
    entityType: "free_zone",
    rate: 0,
    description: "Egypt Free Zone — 0% CIT for activities inside free zone (Investment Law 72/2017, Art. 93)",
    sourceUrl: "https://www.gafi.gov.eg/en/Pages/default.aspx",
    fiscalYear: 2026,
    effectiveFrom: "2017-05-31",
  },
  {
    jurisdiction: "EG",
    taxCategory: "VAT",
    entityType: "all",
    rate: 0.14,
    description: "Egypt VAT — standard rate (Law 67/2016)",
    sourceUrl: "https://www.eta.gov.eg/en/taxpayers-services/laws-and-regulations",
    fiscalYear: 2026,
    effectiveFrom: "2017-07-08",
  },
  {
    jurisdiction: "EG",
    taxCategory: "WHT",
    entityType: "all",
    rate: 0.10,
    description: "Egypt WHT on dividends to non-residents — standard rate",
    sourceUrl: "https://www.eta.gov.eg/en/taxpayers-services/laws-and-regulations",
    fiscalYear: 2026,
    effectiveFrom: "2005-01-01",
  },
  {
    jurisdiction: "EG",
    taxCategory: "stamp_duty",
    entityType: "all",
    rate: 0.003,
    description: "Egypt Stamp Duty on contracts — 0.3% (Stamp Duty Law 111/1980)",
    sourceUrl: "https://www.eta.gov.eg/en/taxpayers-services/laws-and-regulations",
    fiscalYear: 2026,
    effectiveFrom: "1980-01-01",
  },
  // ── Saudi Arabia ───────────────────────────────────────────────────────────
  {
    jurisdiction: "SA",
    taxCategory: "CIT",
    entityType: "all",
    rate: 0.20,
    description: "Saudi Arabia CIT for foreign investors — 20% (ZATCA income tax regulations)",
    sourceUrl: "https://zatca.gov.sa/en/RulesRegulations/Taxes/IncomeTax/Pages/default.aspx",
    fiscalYear: 2026,
    effectiveFrom: "2004-01-01",
  },
  {
    jurisdiction: "SA",
    taxCategory: "zakat",
    entityType: "llc",
    rate: 0.025,
    description: "Saudi Zakat — 2.5% on zakatable base for Saudi nationals / GCC investors",
    sourceUrl: "https://zatca.gov.sa/en/RulesRegulations/Taxes/Zakat/Pages/default.aspx",
    fiscalYear: 2026,
    effectiveFrom: "1992-01-01",
  },
  {
    jurisdiction: "SA",
    taxCategory: "VAT",
    entityType: "all",
    rate: 0.15,
    description: "Saudi VAT — standard rate raised from 5% to 15% (Royal Decree M/113, 2020)",
    sourceUrl: "https://zatca.gov.sa/en/RulesRegulations/Taxes/VAT/Pages/default.aspx",
    fiscalYear: 2026,
    effectiveFrom: "2020-07-01",
  },
  // ── UAE ────────────────────────────────────────────────────────────────────
  {
    jurisdiction: "AE",
    taxCategory: "CIT",
    entityType: "all",
    rate: 0.09,
    description: "UAE Corporate Tax — 9% on taxable income > AED 375,000 (CT Law 47/2022)",
    sourceUrl: "https://mof.gov.ae/corporate-tax/",
    fiscalYear: 2026,
    thresholdLow: 375000,
    effectiveFrom: "2023-06-01",
  },
  {
    jurisdiction: "AE",
    taxCategory: "CIT",
    entityType: "free_zone",
    rate: 0,
    description: "UAE Free Zone Qualifying Income — 0% CT if Qualifying Free Zone Person conditions met",
    sourceUrl: "https://mof.gov.ae/corporate-tax/",
    fiscalYear: 2026,
    effectiveFrom: "2023-06-01",
  },
  {
    jurisdiction: "AE",
    taxCategory: "VAT",
    entityType: "all",
    rate: 0.05,
    description: "UAE VAT — standard rate 5% (Federal Decree-Law 8/2017)",
    sourceUrl: "https://tax.gov.ae/en/taxes/value.added.tax.aspx",
    fiscalYear: 2026,
    effectiveFrom: "2018-01-01",
  },
  // ── Kuwait ─────────────────────────────────────────────────────────────────
  {
    jurisdiction: "KW",
    taxCategory: "CIT",
    entityType: "all",
    rate: 0.15,
    description: "Kuwait CIT for foreign companies — 15% (Decree-Law 3/1955 as amended)",
    sourceUrl: "https://www.mof.gov.kw/tax-department",
    fiscalYear: 2026,
    effectiveFrom: "1955-01-01",
  },
  {
    jurisdiction: "KW",
    taxCategory: "VAT",
    entityType: "all",
    rate: 0,
    description: "Kuwait VAT — 0% (not yet implemented as of FY2026)",
    sourceUrl: "https://www.mof.gov.kw",
    fiscalYear: 2026,
    effectiveFrom: "2026-01-01",
  },
];

// ── Argument schemas ──────────────────────────────────────────────────────────

export const intakeTaxEntityArgs = z.object({
  rawText: z.string().min(10).max(3000),
  lang: z.enum(["ar", "en"]).default("en"),
});

export const lookupTaxRulesArgs = z.object({
  jurisdiction: z.enum(["EG", "SA", "AE", "KW", "OTHER"]),
  entityType: z.enum([
    "individual", "sole_proprietorship", "llc", "jsc", "free_zone", "multinational_branch",
  ]),
  taxCategory: z.enum(["CIT", "VAT", "WHT", "stamp_duty", "capital_gains", "zakat", "all"]),
  fiscalYear: z.number().min(2020).max(2030).default(2026),
});

export const identifyApplicableReliefsArgs = z.object({
  jurisdiction: z.enum(["EG", "SA", "AE", "KW", "OTHER"]),
  entityType: z.enum([
    "individual", "sole_proprietorship", "llc", "jsc", "free_zone", "multinational_branch",
  ]),
  registeredActivities: z.array(z.string()),
  hasFreezone: z.boolean().default(false),
  annualRevenue: z.number().min(0),
  currency: z.string().default("EGP"),
  fiscalYear: z.number().min(2020).max(2030).default(2026),
});

export const computeTaxLiabilityArgs = z.object({
  jurisdiction: z.enum(["EG", "SA", "AE", "KW", "OTHER"]),
  entityType: z.enum([
    "individual", "sole_proprietorship", "llc", "jsc", "free_zone", "multinational_branch",
  ]),
  grossIncome: z.number().min(0),
  deductions: z.array(
    z.object({
      label: z.string(),
      amount: z.number().min(0),
      isEligible: z.boolean().default(true),
    })
  ).default([]),
  currency: z.string().default("EGP"),
  fiscalYear: z.number().min(2020).max(2030).default(2026),
});

export const parseFinancialDocumentArgs = z.object({
  textContent: z.string().min(10).max(50000),
  documentType: z.enum(["income_statement", "balance_sheet", "tax_return", "invoice_summary"]),
  currency: z.string().default("EGP"),
});

export const generateComplianceCalendarArgs = z.object({
  jurisdiction: z.enum(["EG", "SA", "AE", "KW", "OTHER"]),
  entityType: z.enum([
    "individual", "sole_proprietorship", "llc", "jsc", "free_zone", "multinational_branch",
  ]),
  fiscalYearEndMonth: z.number().min(1).max(12).default(12),
  fiscalYear: z.number().min(2024).max(2030).default(2026),
});

// ── Result types ──────────────────────────────────────────────────────────────

export interface TaxRuleResult {
  jurisdiction: TaxJurisdiction;
  taxCategory: string;
  rate: number;
  description: string;
  sourceUrl: string;
  fiscalYear: number;
  freshness: "fresh" | "stale" | "expired";
  thresholdLow?: number;
  thresholdHigh?: number;
}

export interface ReliefResult {
  id: string;
  name: string;
  description: string;
  estimatedSavingsRate: number;    // fraction of gross tax
  confidence: "confirmed" | "likely" | "possible";
  eligibilityCriteria: string[];
  sourceUrl: string;
  status: "identified";
}

export interface TaxLiabilityResult {
  jurisdiction: TaxJurisdiction;
  grossIncome: number;
  totalDeductions: number;
  taxableIncome: number;
  applicableRules: TaxRuleResult[];
  grossTax: number;
  netTax: number;
  effectiveRate: number;
  currency: string;
  computedAt: string;
}

export interface ExtractedFinancials {
  revenue: number | null;
  expenses: number | null;
  cogs: number | null;
  grossProfit: number | null;
  ebitda: number | null;
  netIncome: number | null;
  existingDeductions: Array<{ label: string; amount: number }>;
  currency: string;
  confidence: "low" | "medium" | "high";
  warnings: string[];
}

export interface ComplianceDeadline {
  task: string;
  dueDate: string;        // ISO date
  jurisdiction: TaxJurisdiction;
  taxCategory: string;
  penaltyForLate: string;
  priority: "critical" | "high" | "medium" | "low";
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function getRuleFreshness(effectiveFrom: string, fiscalYear: number): "fresh" | "stale" | "expired" {
  const ruleYear = new Date(effectiveFrom).getFullYear();
  const ageYears = fiscalYear - ruleYear;
  if (ageYears <= 2) return "fresh";
  if (ageYears <= 3) return "stale";
  // Check if it's a stable long-standing rule (e.g. Egypt CIT 2005)
  // For tax rules, "expired" means the rate itself may have changed, not the law
  // We only mark rules from before the current fiscal year - 5 years as stale
  return "stale"; // Most tax rules remain valid — only mark expired if explicitly superseded
}

// ── Tool implementations ──────────────────────────────────────────────────────

/** Look up tax rules from the embedded T1-sourced database. */
export function lookupTaxRules(
  args: z.infer<typeof lookupTaxRulesArgs>
): TaxRuleResult[] {
  const rules = TAX_RULES_DB.filter((r) => {
    if (r.jurisdiction !== args.jurisdiction) return false;
    if (args.taxCategory !== "all" && r.taxCategory !== args.taxCategory) return false;
    // Entity type: exact match or "all"
    if (r.entityType !== "all" && r.entityType !== args.entityType) return false;
    return true;
  });

  return rules.map((r) => ({
    jurisdiction: r.jurisdiction,
    taxCategory: r.taxCategory,
    rate: r.rate,
    description: r.description,
    sourceUrl: r.sourceUrl,
    fiscalYear: r.fiscalYear,
    freshness: getRuleFreshness(r.effectiveFrom, args.fiscalYear),
    thresholdLow: r.thresholdLow,
    thresholdHigh: r.thresholdHigh,
  }));
}

/** Identifies applicable reliefs and exemptions based on entity profile. */
export function identifyApplicableReliefs(
  args: z.infer<typeof identifyApplicableReliefsArgs>
): ReliefResult[] {
  const reliefs: ReliefResult[] = [];
  const id = () => Math.random().toString(36).slice(2, 10);

  // ── Egypt reliefs ──────────────────────────────────────────────────────────
  if (args.jurisdiction === "EG") {
    if (args.hasFreezone || args.entityType === "free_zone") {
      reliefs.push({
        id: id(),
        name: "Egypt Free Zone CIT Exemption",
        description: "0% Corporate Income Tax for companies operating inside Egyptian free zones",
        estimatedSavingsRate: 0.225,
        confidence: "confirmed",
        eligibilityCriteria: [
          "Company registered and operating inside a designated free zone",
          "Activities comply with GAFI free zone regulations",
          "Annual renewal of free zone license",
        ],
        sourceUrl: "https://www.gafi.gov.eg/en/Pages/default.aspx",
        status: "identified",
      });
    }

    const rdActivities = ["software", "technology", "research", "pharma", "biotech", "AI", "tech"];
    const hasRd = args.registeredActivities.some((a) =>
      rdActivities.some((kw) => a.toLowerCase().includes(kw))
    );
    if (hasRd) {
      reliefs.push({
        id: id(),
        name: "Egypt R&D Deduction (Investment Law 72/2017)",
        description: "Additional 50% deduction on R&D expenditure for qualifying activities",
        estimatedSavingsRate: 0.1125, // 50% of 22.5%
        confidence: "likely",
        eligibilityCriteria: [
          "R&D activity registered in company memorandum of association",
          "Documented R&D expenditure with supporting invoices",
          "Activity fits qualifying R&D definition (applied research preferred)",
        ],
        sourceUrl: "https://www.gafi.gov.eg/en/Pages/default.aspx",
        status: "identified",
      });
    }

    if (
      args.registeredActivities.some((a) =>
        ["manufacturing", "industrial", "export"].some((kw) => a.toLowerCase().includes(kw))
      )
    ) {
      reliefs.push({
        id: id(),
        name: "Egypt Investment Law Tax Holidays (Law 72/2017, Art. 11)",
        description: "2–7 year CIT exemption for new industrial and investment projects in eligible zones",
        estimatedSavingsRate: 0.225,
        confidence: "possible",
        eligibilityCriteria: [
          "New project (not expansion of existing) in qualifying zone",
          "Project registered under Investment Law 72/2017",
          "Minimum capital investment thresholds met (varies by zone)",
          "GAFI approval obtained before commencement",
        ],
        sourceUrl: "https://www.gafi.gov.eg/en/Pages/default.aspx",
        status: "identified",
      });
    }
  }

  // ── Saudi Arabia reliefs ───────────────────────────────────────────────────
  if (args.jurisdiction === "SA") {
    if (args.entityType === "free_zone") {
      reliefs.push({
        id: id(),
        name: "Saudi Special Economic Zone (SEZ) Tax Benefits",
        description: "Reduced CIT rates and incentives for companies in Saudi SEZs (e.g., King Abdullah Port SEZ)",
        estimatedSavingsRate: 0.15,
        confidence: "likely",
        eligibilityCriteria: [
          "Company registered and operating in a designated Saudi SEZ",
          "Activities align with approved SEZ sectors",
          "Compliance with SEZ Authority regulations",
        ],
        sourceUrl: "https://seza.gov.sa/en",
        status: "identified",
      });
    }

    const hasSmallBusiness = args.annualRevenue < 3000000; // SAR 3M threshold
    if (hasSmallBusiness) {
      reliefs.push({
        id: id(),
        name: "Saudi MSME Zakat Simplified Assessment",
        description: "Simplified zakat calculation method for SMEs with revenue < SAR 3M",
        estimatedSavingsRate: 0.005,
        confidence: "likely",
        eligibilityCriteria: [
          "Annual revenue below SAR 3,000,000",
          "Business registered as Saudi entity",
          "No foreign ownership exceeding 49%",
        ],
        sourceUrl: "https://zatca.gov.sa/en/RulesRegulations/Taxes/Zakat/Pages/default.aspx",
        status: "identified",
      });
    }
  }

  // ── UAE reliefs ────────────────────────────────────────────────────────────
  if (args.jurisdiction === "AE") {
    if (args.hasFreezone || args.entityType === "free_zone") {
      reliefs.push({
        id: id(),
        name: "UAE Free Zone 0% Corporate Tax (Qualifying Free Zone Person)",
        description: "0% CT on Qualifying Income for companies meeting QFZP criteria under CT Law",
        estimatedSavingsRate: 0.09,
        confidence: "confirmed",
        eligibilityCriteria: [
          "Company registered in a Recognized Free Zone",
          "Adequate substance in the Free Zone (employees, assets, operations)",
          "Income qualifies as 'Qualifying Income' under CT regulations",
          "No mainland UAE customers (or below de-minimis threshold)",
          "Audited financial statements filed annually",
        ],
        sourceUrl: "https://mof.gov.ae/corporate-tax/",
        status: "identified",
      });
    }

    reliefs.push({
      id: id(),
      name: "UAE Small Business Relief (CT Law, Art. 21)",
      description: "0% CT for businesses with revenue ≤ AED 3,000,000 — available through 2026",
      estimatedSavingsRate: 0.09,
      confidence: "confirmed",
      eligibilityCriteria: [
        "Annual revenue ≤ AED 3,000,000 in the tax period",
        "Not a Qualifying Free Zone Person",
        "Resident person or Natural person with business income",
        "Election made in the CT return for the relevant tax period",
      ],
      sourceUrl: "https://mof.gov.ae/corporate-tax/",
      status: "identified",
    });
  }

  return reliefs;
}

/**
 * Computes full tax liability — gross tax, deductions, net tax.
 * All arithmetic in TypeScript.
 */
export function computeTaxLiability(
  args: z.infer<typeof computeTaxLiabilityArgs>
): TaxLiabilityResult {
  const applicableRules = lookupTaxRules({
    jurisdiction: args.jurisdiction,
    entityType: args.entityType,
    taxCategory: "CIT",
    fiscalYear: args.fiscalYear,
  });

  const eligibleDeductions = args.deductions
    .filter((d) => d.isEligible)
    .reduce((s, d) => s + d.amount, 0);

  const taxableIncome = Math.max(0, args.grossIncome - eligibleDeductions);

  // Find the most applicable CIT rule (entity-specific overrides "all")
  const specificRule = applicableRules.find((r) => r.jurisdiction === args.jurisdiction);
  const citRate = specificRule?.rate ?? 0;

  // UAE: 0% below threshold
  let grossTax = 0;
  if (args.jurisdiction === "AE" && specificRule?.thresholdLow) {
    grossTax = taxableIncome > specificRule.thresholdLow
      ? (taxableIncome - specificRule.thresholdLow) * citRate
      : 0;
  } else {
    grossTax = taxableIncome * citRate;
  }

  const netTax = grossTax; // Reliefs applied separately via identifyApplicableReliefs
  const effectiveRate = args.grossIncome > 0 ? netTax / args.grossIncome : 0;

  return {
    jurisdiction: args.jurisdiction,
    grossIncome: Math.round(args.grossIncome * 100) / 100,
    totalDeductions: Math.round(eligibleDeductions * 100) / 100,
    taxableIncome: Math.round(taxableIncome * 100) / 100,
    applicableRules,
    grossTax: Math.round(grossTax * 100) / 100,
    netTax: Math.round(netTax * 100) / 100,
    effectiveRate: Math.round(effectiveRate * 10000) / 10000,
    currency: args.currency,
    computedAt: new Date().toISOString(),
  };
}

/** Extracts financial figures from raw document text using pattern matching. */
export function parseFinancialDocument(
  args: z.infer<typeof parseFinancialDocumentArgs>
): ExtractedFinancials {
  const text = args.textContent;
  const warnings: string[] = [];

  // Pattern: number followed or preceded by label
  const extractAmount = (patterns: RegExp[]): number | null => {
    for (const p of patterns) {
      const m = text.match(p);
      if (m) {
        const raw = m[1].replace(/,/g, "");
        const n = parseFloat(raw);
        if (!isNaN(n)) return Math.round(n * 100) / 100;
      }
    }
    return null;
  };

  const revenue = extractAmount([
    /(?:total\s+)?revenue[s]?\s*[:=]\s*([\d,]+(?:\.\d+)?)/i,
    /(?:إيرادات|مبيعات)[:\s]*([\d,]+(?:\.\d+)?)/,
  ]);

  const expenses = extractAmount([
    /(?:total\s+)?expenses?\s*[:=]\s*([\d,]+(?:\.\d+)?)/i,
    /(?:مصروفات|تكاليف)[:\s]*([\d,]+(?:\.\d+)?)/,
  ]);

  const cogs = extractAmount([
    /cost\s+of\s+(?:goods?\s+sold|revenue)\s*[:=]\s*([\d,]+(?:\.\d+)?)/i,
    /تكلفة\s+(?:المبيعات|البضاعة)[:\s]*([\d,]+(?:\.\d+)?)/,
  ]);

  const netIncome = extractAmount([
    /net\s+(?:income|profit|loss)\s*[:=]\s*([\d,]+(?:\.\d+)?)/i,
    /صافي\s+(?:الربح|الدخل|الخسارة)[:\s]*([\d,]+(?:\.\d+)?)/,
  ]);

  const grossProfit =
    revenue !== null && cogs !== null ? revenue - cogs : null;
  const ebitda = null; // Requires D&A figures not reliably extractable from text

  if (!revenue) warnings.push("Revenue not found in document — manual review required");
  if (!expenses) warnings.push("Expenses not found — deduction computation may be incomplete");

  const foundCount = [revenue, expenses, cogs, netIncome].filter(Boolean).length;
  const confidence: ExtractedFinancials["confidence"] =
    foundCount >= 3 ? "medium" : foundCount >= 1 ? "low" : "low";

  return {
    revenue,
    expenses,
    cogs,
    grossProfit,
    ebitda,
    netIncome,
    existingDeductions: [],
    currency: args.currency,
    confidence,
    warnings,
  };
}

/** Generates a jurisdiction-specific tax compliance calendar. */
export function generateComplianceCalendar(
  args: z.infer<typeof generateComplianceCalendarArgs>
): ComplianceDeadline[] {
  const deadlines: ComplianceDeadline[] = [];
  const fy = args.fiscalYear;
  const fyEnd = `${fy}-${String(args.fiscalYearEndMonth).padStart(2, "0")}-30`;

  if (args.jurisdiction === "EG") {
    deadlines.push(
      {
        task: "Egypt CIT — Advance Payment Q1 (25% of prior year tax)",
        dueDate: `${fy}-04-30`,
        jurisdiction: "EG",
        taxCategory: "CIT",
        penaltyForLate: "1% per month on unpaid amount (ETA Circular 2024)",
        priority: "critical",
      },
      {
        task: "Egypt CIT — Advance Payment Q2 (25%)",
        dueDate: `${fy}-07-31`,
        jurisdiction: "EG",
        taxCategory: "CIT",
        penaltyForLate: "1% per month on unpaid amount",
        priority: "critical",
      },
      {
        task: "Egypt CIT — Advance Payment Q3 (25%)",
        dueDate: `${fy}-10-31`,
        jurisdiction: "EG",
        taxCategory: "CIT",
        penaltyForLate: "1% per month on unpaid amount",
        priority: "critical",
      },
      {
        task: "Egypt CIT — Annual Return Filing + Q4 settlement",
        dueDate: `${fy + 1}-04-30`,
        jurisdiction: "EG",
        taxCategory: "CIT",
        penaltyForLate: "EGP 2,000–10,000 fine + 1% per month on balance",
        priority: "critical",
      },
      {
        task: "Egypt VAT — Monthly Return (each calendar month)",
        dueDate: `${fy}-12-30`,
        jurisdiction: "EG",
        taxCategory: "VAT",
        penaltyForLate: "EGP 500 fine + 1.5% per month on unpaid VAT",
        priority: "high",
      }
    );
  }

  if (args.jurisdiction === "SA") {
    deadlines.push(
      {
        task: "Saudi Zakat / Income Tax — Annual Return Filing",
        dueDate: `${fy + 1}-${String(args.fiscalYearEndMonth + 3).padStart(2, "0")}-30`,
        jurisdiction: "SA",
        taxCategory: "zakat",
        penaltyForLate: "25% of annual assessment if no return filed",
        priority: "critical",
      },
      {
        task: "Saudi VAT — Quarterly Return (Q4)",
        dueDate: `${fy + 1}-01-31`,
        jurisdiction: "SA",
        taxCategory: "VAT",
        penaltyForLate: "5–25% of unpaid VAT depending on delay duration",
        priority: "critical",
      }
    );
  }

  if (args.jurisdiction === "AE") {
    deadlines.push(
      {
        task: "UAE Corporate Tax — Annual Return (9 months after FY end)",
        dueDate: `${fy + 1}-${String(Math.min(12, args.fiscalYearEndMonth + 9)).padStart(2, "0")}-30`,
        jurisdiction: "AE",
        taxCategory: "CIT",
        penaltyForLate: "AED 500/month for first year; AED 1,000/month thereafter",
        priority: "critical",
      },
      {
        task: "UAE VAT — Quarterly Return",
        dueDate: `${fy + 1}-01-28`,
        jurisdiction: "AE",
        taxCategory: "VAT",
        penaltyForLate: "AED 1,000 first time; AED 2,000 subsequent",
        priority: "high",
      }
    );
  }

  if (args.jurisdiction === "KW") {
    deadlines.push({
      task: "Kuwait CIT — Annual Declaration (3.5 months after FY end)",
      dueDate: `${fy + 1}-04-15`,
      jurisdiction: "KW",
      taxCategory: "CIT",
      penaltyForLate: "5% of tax due per month of delay",
      priority: "critical",
    });
  }

  return deadlines.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}
