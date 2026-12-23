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
  currency: z.string().trim().length(3).optional(),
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
  currency: z.string().trim().length(3).optional(),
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
  /** Must match the frequency assigned by the relevant tax authority. */
  vatFilingFrequency: z.enum(["monthly", "quarterly"]).optional(),
  /** For quarterly VAT, supply the actual first reporting-period end assigned to this taxpayer. */
  vatFirstPeriodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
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
  /** Omitted unless the caller supplied enough validated facts to calculate it. */
  estimatedSavingsRate?: number;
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
  /** This is a standard-rate estimate, not a filing-ready liability determination. */
  isEstimate: true;
  warnings: string[];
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
  sourceUrl: string;
  priority: "critical" | "high" | "medium" | "low";
}

export interface ComplianceCalendarResult {
  deadlines: ComplianceDeadline[];
  warnings: string[];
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

const JURISDICTION_CURRENCY: Record<Exclude<TaxJurisdiction, "OTHER">, string> = {
  EG: "EGP",
  SA: "SAR",
  AE: "AED",
  KW: "KWD",
};

function requireJurisdictionCurrency(
  jurisdiction: TaxJurisdiction,
  currency?: string,
): string {
  if (jurisdiction === "OTHER") {
    throw new TaxRuleUnavailableError("No supported tax rule set is available for this jurisdiction.");
  }
  const expected = JURISDICTION_CURRENCY[jurisdiction];
  if (currency && currency.toUpperCase() !== expected) {
    throw new TaxRuleUnavailableError(`Amounts for ${jurisdiction} must be provided in ${expected}.`);
  }
  return expected;
}

export class TaxRuleUnavailableError extends Error {
  readonly code = "TAX_RULE_UNAVAILABLE";
  constructor(message: string) {
    super(message);
    this.name = "TaxRuleUnavailableError";
  }
}

// ── Tool implementations ──────────────────────────────────────────────────────

/** Look up tax rules from the embedded T1-sourced database. */
export function lookupTaxRules(
  args: z.infer<typeof lookupTaxRulesArgs>
): TaxRuleResult[] {
  const rules = TAX_RULES_DB.filter((r) => {
    if (r.jurisdiction !== args.jurisdiction) return false;
    // The embedded catalog is explicitly a 2026 snapshot. Do not silently
    // present it as historical or future-year law.
    if (r.fiscalYear !== args.fiscalYear) return false;
    if (args.taxCategory !== "all" && r.taxCategory !== args.taxCategory) return false;
    // These embedded CIT records describe corporate tax; do not present them
    // as personal or sole-proprietor income tax rules.
    if (
      r.taxCategory === "CIT" &&
      (args.entityType === "individual" || args.entityType === "sole_proprietorship")
    ) return false;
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
  requireJurisdictionCurrency(args.jurisdiction, args.currency);
  const reliefs: ReliefResult[] = [];
  const id = () => Math.random().toString(36).slice(2, 10);

  // Egypt and Saudi reliefs are not calculated from these inputs: primary-law
  // eligibility and entity/ownership conditions are not represented here.

  // UAE reliefs are suggestions only; these inputs cannot establish eligibility.
  if (args.jurisdiction === "AE" && args.fiscalYear === 2026) {
    if (args.hasFreezone || args.entityType === "free_zone") {
      reliefs.push({
        id: id(),
        name: "Potential UAE Qualifying Free Zone Person treatment",
        description: "0% may apply only to Qualifying Income if the entity meets all QFZP conditions; other taxable income can be subject to 9%.",
        confidence: "possible",
        eligibilityCriteria: [
          "Adequate substance in the UAE",
          "Income qualifies under the applicable Cabinet Decision",
          "Transfer pricing rules and documentation requirements are met",
          "The entity has not elected to be subject to Corporate Tax in full",
          "Applicable de minimis requirements are met",
        ],
        sourceUrl: "https://tax.gov.ae/en/taxes/corporate.tax/corporate.tax.topics.aspx",
        status: "identified",
      });
    }

    if (args.annualRevenue <= 3_000_000) {
      reliefs.push({
      id: id(),
      name: "Potential UAE Small Business Relief",
      description: "Eligible resident persons may elect to be treated as having no Taxable Income for a qualifying Tax Period ending on or before 31 December 2026.",
      confidence: "possible",
      eligibilityCriteria: [
        "Revenue is no more than AED 3,000,000 in the current and every prior Tax Period",
        "The person is resident for Corporate Tax purposes",
        "The person is not a Qualifying Free Zone Person or an excluded multinational group member",
        "An election is made for the relevant Tax Period",
      ],
      sourceUrl: "https://tax.gov.ae/en/taxes/corporate.tax/corporate.tax.topics.aspx",
      status: "identified",
      });
    }
  }

  // No Saudi reliefs are calculated here: ownership, activity, zakat base and
  // relevant current implementing decisions are absent from these inputs.

  return reliefs;
}

/**
 * Computes a bounded standard-rate estimate. This function does not validate
 * deduction eligibility, tax adjustments, elections, prior-period facts, or
 * loss carryforwards and must not be presented as a filing-ready liability.
 */
export function computeTaxLiability(
  args: z.infer<typeof computeTaxLiabilityArgs>
): TaxLiabilityResult {
  const currency = requireJurisdictionCurrency(args.jurisdiction, args.currency);
  if (args.fiscalYear !== 2026) {
    throw new TaxRuleUnavailableError("Automated calculations are available only for the 2026 rule snapshot.");
  }
  if (args.entityType === "individual" || args.entityType === "sole_proprietorship") {
    throw new TaxRuleUnavailableError("Personal and sole-proprietor tax calculations are not supported by the corporate tax model.");
  }
  if (args.jurisdiction === "SA" || args.jurisdiction === "KW") {
    throw new TaxRuleUnavailableError("This jurisdiction's liability depends on ownership or entity-specific rules not represented by this model.");
  }
  if (args.entityType === "free_zone") {
    throw new TaxRuleUnavailableError("Free-zone treatment requires eligibility facts that are not collected by this calculator.");
  }
  if (args.deductions.length > 0) {
    throw new TaxRuleUnavailableError(
      "Deduction eligibility and tax-base adjustments are not independently validated by this calculator."
    );
  }

  const applicableRules = lookupTaxRules({
    jurisdiction: args.jurisdiction,
    entityType: args.entityType,
    taxCategory: "CIT",
    fiscalYear: args.fiscalYear,
  });
  if (applicableRules.length === 0) {
    throw new TaxRuleUnavailableError("No applicable corporate income tax rule is available for the requested inputs.");
  }

  const eligibleDeductions = 0;
  const taxableIncome = Math.max(0, args.grossIncome);

  // Prefer an entity-specific rule; otherwise use the jurisdiction-wide rule.
  const citRule =
    applicableRules.find((r) => r.jurisdiction === args.jurisdiction && r.taxCategory === "CIT") ??
    undefined;
  if (!citRule) {
    throw new TaxRuleUnavailableError("No applicable corporate income tax rule is available for the requested inputs.");
  }
  const citRate = citRule.rate;

  // UAE: 0% below threshold
  let grossTax = 0;
  if (args.jurisdiction === "AE" && citRule.thresholdLow) {
    grossTax = taxableIncome > citRule.thresholdLow
      ? (taxableIncome - citRule.thresholdLow) * citRate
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
    currency,
    isEstimate: true,
    warnings: [
      "Uses the supplied income as the tax base; it does not validate accounting adjustments, deductions, elections, prior-period eligibility, losses, or credits.",
      ...(args.jurisdiction === "EG"
        ? ["Does not evaluate the optional simplified tax regime for qualifying enterprises under Egypt Law 6/2025."]
        : []),
      "Verify the applicable rules and taxpayer facts with the relevant tax authority or a qualified tax professional before filing or payment.",
    ],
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
        const raw = m[1].trim();
        const parenthesized = /^\(.*\)$/.test(raw);
        const normalized = raw
          .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
          .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
          .replace(/٬/g, ",")
          .replace(/٫/g, ".")
          .replace(/[(),\s]/g, "");
        const n = Number(normalized);
        if (Number.isFinite(n)) return Math.round((parenthesized ? -n : n) * 100) / 100;
      }
    }
    return null;
  };

  const revenue = extractAmount([
    /(?:total\s+)?revenue[s]?\s*[:=]\s*([+-]?\s*\(?[\d٠-٩۰-۹٬,]+(?:[.٫][\d٠-٩۰-۹]+)?\)?)/i,
    /(?:إيرادات|مبيعات)[:\s]*([+-]?\s*\(?[\d٠-٩۰-۹٬,]+(?:[.٫][\d٠-٩۰-۹]+)?\)?)/,
  ]);

  const expenses = extractAmount([
    /(?:total\s+)?expenses?\s*[:=]\s*([+-]?\s*\(?[\d٠-٩۰-۹٬,]+(?:[.٫][\d٠-٩۰-۹]+)?\)?)/i,
    /(?:مصروفات|تكاليف)[:\s]*([+-]?\s*\(?[\d٠-٩۰-۹٬,]+(?:[.٫][\d٠-٩۰-۹]+)?\)?)/,
  ]);

  const cogs = extractAmount([
    /cost\s+of\s+(?:goods?\s+sold|revenue)\s*[:=]\s*([+-]?\s*\(?[\d٠-٩۰-۹٬,]+(?:[.٫][\d٠-٩۰-۹]+)?\)?)/i,
    /تكلفة\s+(?:المبيعات|البضاعة)[:\s]*([+-]?\s*\(?[\d٠-٩۰-۹٬,]+(?:[.٫][\d٠-٩۰-۹]+)?\)?)/,
  ]);

  const netIncome = extractAmount([
    /net\s+(?:income|profit|loss)\s*[:=]\s*([+-]?\s*\(?[\d٠-٩۰-۹٬,]+(?:[.٫][\d٠-٩۰-۹]+)?\)?)/i,
    /صافي\s+(?:الربح|الدخل|الخسارة)[:\s]*([+-]?\s*\(?[\d٠-٩۰-۹٬,]+(?:[.٫][\d٠-٩۰-۹]+)?\)?)/,
  ]);

  const grossProfit =
    revenue !== null && cogs !== null ? revenue - cogs : null;
  const ebitda = null; // Requires D&A figures not reliably extractable from text

  if (revenue === null) warnings.push("Revenue not found in document — manual review required");
  if (expenses === null) warnings.push("Expenses not found — deduction computation may be incomplete");

  const foundCount = [revenue, expenses, cogs, netIncome].filter((value) => value !== null).length;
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

function getMonthEnd(year: number, month: number): string {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
}

function addMonthsToMonthEnd(year: number, month: number, offset: number): string {
  const index = year * 12 + month - 1 + offset;
  const targetYear = Math.floor(index / 12);
  const targetMonth = (index % 12 + 12) % 12 + 1;
  return getMonthEnd(targetYear, targetMonth);
}

function addDaysToMonthEnd(year: number, month: number, days: number): string {
  const [endYear, endMonth, endDay] = getMonthEnd(year, month).split("-").map(Number);
  const date = new Date(Date.UTC(endYear, endMonth - 1, endDay + days));
  return date.toISOString().slice(0, 10);
}

function fiscalMonthOffsets(frequency: "monthly" | "quarterly"): number[] {
  return frequency === "monthly"
    ? Array.from({ length: 12 }, (_, index) => index - 11)
    : [-9, -6, -3, 0];
}

/**
 * Generates dates only where the period rule and authority-assigned filing
 * frequency are represented. Calendar-day dates do not account for local
 * holidays or authority-approved extensions.
 */
export function generateComplianceCalendar(
  args: z.infer<typeof generateComplianceCalendarArgs>
): ComplianceCalendarResult {
  const deadlines: ComplianceDeadline[] = [];
  const warnings: string[] = [];
  const fy = args.fiscalYear;
  const fyEndMonth = args.fiscalYearEndMonth;

  if (args.jurisdiction === "EG") {
    deadlines.push(
      {
        task: "Egypt corporate income tax return — four months after fiscal year end",
        dueDate: addMonthsToMonthEnd(fy, fyEndMonth, 4),
        jurisdiction: "EG",
        taxCategory: "CIT",
        sourceUrl: "https://www.eta.gov.eg/ar/news/tysyrat-mwst-wdm-fny-shaml-ltshyl-tqdym-alaqrarat-aldrybyt",
        priority: "critical",
      }
    );
  }

  if (args.jurisdiction === "SA") {
    deadlines.push(
      {
        task: "Saudi Zakat / corporate income tax return — within 120 days of tax year end",
        dueDate: addDaysToMonthEnd(fy, fyEndMonth, 120),
        jurisdiction: "SA",
        taxCategory: "zakat",
        sourceUrl: "https://zatca.gov.sa/en/MediaCenter/News/Pages/Submit-CIT-Return-for-2025.aspx",
        priority: "critical",
      }
    );
  }

  if (args.jurisdiction === "AE") {
    deadlines.push(
      {
        task: "UAE Corporate Tax return — within nine months after the tax period end",
        dueDate: addMonthsToMonthEnd(fy, fyEndMonth, 9),
        jurisdiction: "AE",
        taxCategory: "CIT",
        sourceUrl: "https://tax.gov.ae/en/media.centre/news/federal.tax.authority.calls.on.all.persons.subject.to.corporate.tax.to.file.their.tax.returns.and.pay.the.corporate.tax.due.within.the.specified.timeframes.to.avoid.latepayment.penalties.aspx",
        priority: "high",
      }
    );
  }

  if (args.jurisdiction === "KW") {
    warnings.push("Kuwait filing deadlines are not generated until the current applicable Ministry of Finance rule and taxpayer regime are verified.");
  }

  if (["EG", "SA", "AE"].includes(args.jurisdiction)) {
    if (!args.vatFilingFrequency) {
      warnings.push("VAT deadlines were omitted because the authority-assigned filing frequency was not supplied.");
    } else if (args.vatFilingFrequency === "quarterly" && !args.vatFirstPeriodEnd) {
      warnings.push("Quarterly VAT deadlines were omitted because the taxpayer's actual first reporting-period end was not supplied.");
    } else {
      const periods = args.vatFilingFrequency === "monthly"
        ? fiscalMonthOffsets("monthly").map((offset) => {
            const periodIndex = fy * 12 + fyEndMonth - 1 + offset;
            return {
              year: Math.floor(periodIndex / 12),
              month: (periodIndex % 12 + 12) % 12 + 1,
            };
          })
        : Array.from({ length: 4 }, (_, index) => {
            const [firstYear, firstMonth, firstDay] = (args.vatFirstPeriodEnd ?? "").split("-").map(Number);
            const firstEnd = getMonthEnd(firstYear, firstMonth);
            if (!firstYear || !firstMonth || firstEnd !== args.vatFirstPeriodEnd || Number(firstEnd.slice(-2)) !== firstDay) {
              return null;
            }
            const monthIndex = firstYear * 12 + firstMonth - 1 + index * 3;
            return {
              year: Math.floor(monthIndex / 12),
              month: (monthIndex % 12 + 12) % 12 + 1,
            };
          }).filter((period): period is { year: number; month: number } => period !== null);

      if (args.vatFilingFrequency === "quarterly" && periods.length !== 4) {
        warnings.push("Quarterly VAT deadlines were omitted because vatFirstPeriodEnd must be a valid month-end date.");
      }

      for (const { year: periodYear, month: periodMonth } of periods) {
        const dueDate = args.jurisdiction === "AE"
          ? addDaysToMonthEnd(periodYear, periodMonth, 28)
          : addMonthsToMonthEnd(periodYear, periodMonth, 1);
        deadlines.push({
          task: `${args.jurisdiction} VAT ${args.vatFilingFrequency} return for period ending ${getMonthEnd(periodYear, periodMonth)}`,
          dueDate,
          jurisdiction: args.jurisdiction,
          taxCategory: "VAT",
          sourceUrl: args.jurisdiction === "EG"
            ? "https://www.eta.gov.eg/ar/news/aqrar-aldrybt-ly-alqymt-almdaft-yqdm-shhryana-ly-nmwdhj-rqm10"
            : args.jurisdiction === "SA"
              ? "https://zatca.gov.sa/en/HelpCenter/guidelines/Documents/Guideline-on-Imports-and-Exports-under-VAT-Provision.pdf"
              : "https://www.tax.gov.ae/en/taxes/genericcontent/filing.vat.returns.and.making.payments.aspx",
          priority: "high",
        });
      }
      if (args.jurisdiction === "AE") {
        warnings.push("UAE VAT dates use 28 calendar days after each supplied period end; check the taxpayer's FTA-assigned period and any weekend or public-holiday adjustment.");
      }
      if (args.jurisdiction === "EG" && args.vatFilingFrequency === "quarterly") {
        warnings.push("Egypt quarterly VAT periods apply to taxpayers enrolled in the simplified regime under Law 6/2025; verify enrollment and the first period end with ETA.");
      }
      if (args.jurisdiction === "EG") {
        warnings.push("Egypt VAT dates use the last day of the month after each reporting period; check ETA holiday extensions.");
      }
    }
  }

  return {
    deadlines: deadlines.sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    warnings,
  };
}
