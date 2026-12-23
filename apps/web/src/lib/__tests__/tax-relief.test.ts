import { describe, expect, it } from "vitest";
import {
  computeTaxLiability,
  generateComplianceCalendar,
  identifyApplicableReliefs,
  parseFinancialDocument,
  TaxRuleUnavailableError,
} from "../../../../../packages/tools/tax-relief";

describe("tax relief conservative boundaries", () => {
  it("refuses to apply caller-asserted deductions without an eligibility model", () => {
    expect(() => computeTaxLiability({
      jurisdiction: "EG",
      entityType: "llc",
      grossIncome: 1_000_000,
      deductions: [{ label: "unsupported expense", amount: 500_000, isEligible: true }],
      currency: "EGP",
      fiscalYear: 2026,
    })).toThrow(TaxRuleUnavailableError);
  });

  it("labels the standard-rate result as an estimate with its limitations", () => {
    const result = computeTaxLiability({
      jurisdiction: "EG",
      entityType: "llc",
      grossIncome: 1_000_000,
      deductions: [],
      currency: "EGP",
      fiscalYear: 2026,
    });

    expect(result.isEstimate).toBe(true);
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(result.totalDeductions).toBe(0);
  });

  it("does not suggest UAE Small Business Relief above the annual revenue ceiling", () => {
    const reliefs = identifyApplicableReliefs({
      jurisdiction: "AE",
      entityType: "llc",
      registeredActivities: [],
      hasFreezone: false,
      annualRevenue: 3_000_001,
      currency: "AED",
      fiscalYear: 2026,
    });

    expect(reliefs.some((relief) => relief.name.includes("Small Business Relief"))).toBe(false);
  });

  it("does not invent a savings rate when eligibility facts are incomplete", () => {
    const reliefs = identifyApplicableReliefs({
      jurisdiction: "AE",
      entityType: "llc",
      registeredActivities: [],
      hasFreezone: false,
      annualRevenue: 2_000_000,
      currency: "AED",
      fiscalYear: 2026,
    });
    const relief = reliefs.find((candidate) => candidate.name.includes("Small Business Relief"));

    expect(relief?.confidence).toBe("possible");
    expect(relief?.estimatedSavingsRate).toBeUndefined();
  });

  it("preserves zero balances and parses negative and Arabic-indic amounts", () => {
    const result = parseFinancialDocument({
      textContent: "Revenue: 0\nExpenses: 0\nNet loss: (١٬٢٥٠٫٥٠)",
      documentType: "income_statement",
      currency: "EGP",
    });

    expect(result.revenue).toBe(0);
    expect(result.expenses).toBe(0);
    expect(result.netIncome).toBe(-1250.5);
    expect(result.warnings).not.toContain("Revenue not found in document — manual review required");
    expect(result.warnings).not.toContain("Expenses not found — deduction computation may be incomplete");
  });

  it("builds the Egyptian annual return and monthly VAT dates for a calendar fiscal year", () => {
    const calendar = generateComplianceCalendar({
      jurisdiction: "EG",
      entityType: "llc",
      fiscalYearEndMonth: 12,
      fiscalYear: 2026,
      vatFilingFrequency: "monthly",
    });
    const cit = calendar.deadlines.find((deadline) => deadline.taxCategory === "CIT");
    const vat = calendar.deadlines.filter((deadline) => deadline.taxCategory === "VAT");

    expect(cit?.dueDate).toBe("2027-04-30");
    expect(vat).toHaveLength(12);
    expect(vat[0].dueDate).toBe("2026-02-28");
    expect(vat[11].dueDate).toBe("2027-01-31");
    expect(calendar.warnings.some((warning) => warning.includes("holiday extensions"))).toBe(true);
  });

  it("uses the supplied Egyptian financial year end and omits VAT dates without assigned frequency", () => {
    const calendar = generateComplianceCalendar({
      jurisdiction: "EG",
      entityType: "llc",
      fiscalYearEndMonth: 10,
      fiscalYear: 2026,
    });

    expect(calendar.deadlines.find((deadline) => deadline.taxCategory === "CIT")?.dueDate).toBe("2027-02-28");
    expect(calendar.deadlines.some((deadline) => deadline.taxCategory === "VAT")).toBe(false);
    expect(calendar.warnings[0]).toContain("filing frequency");
  });

  it("generates Egyptian quarterly VAT periods only when that assigned frequency is explicit", () => {
    const calendar = generateComplianceCalendar({
      jurisdiction: "EG",
      entityType: "llc",
      fiscalYearEndMonth: 12,
      fiscalYear: 2026,
      vatFilingFrequency: "quarterly",
      vatFirstPeriodEnd: "2026-03-31",
    });
    const vat = calendar.deadlines.filter((deadline) => deadline.taxCategory === "VAT");

    expect(vat).toHaveLength(4);
    expect(vat.map((deadline) => deadline.dueDate)).toEqual([
      "2026-04-30", "2026-07-31", "2026-10-31", "2027-01-31",
    ]);
    expect(calendar.warnings.some((warning) => warning.includes("Law 6/2025"))).toBe(true);
  });

  it("does not guess quarterly VAT periods from the fiscal year end", () => {
    const calendar = generateComplianceCalendar({
      jurisdiction: "EG",
      entityType: "llc",
      fiscalYearEndMonth: 12,
      fiscalYear: 2026,
      vatFilingFrequency: "quarterly",
    });

    expect(calendar.deadlines.filter((deadline) => deadline.taxCategory === "VAT")).toEqual([]);
    expect(calendar.warnings.some((warning) => warning.includes("first reporting-period end"))).toBe(true);
  });
});
