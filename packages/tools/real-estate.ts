/**
 * Real Estate Valuation Tools — deterministic property valuation models.
 *
 * Hard rules:
 *  - ALL financial calculations (DCF, IRR, Cap Rate, NPV) in TypeScript.
 *    LLM never produces valuation numbers.
 *  - Output is ALWAYS a range (low/mid/high), never a single number.
 *  - Confidence "high" only when ≥ 2 methods agree within 15%.
 *  - ALL price benchmarks must pass T1/T2 source tier check from analysis.ts.
 *    Real estate prices backed by T3 sources → labeled [insufficient evidence].
 *  - Supported jurisdictions: EG (Egypt), SA (Saudi), AE (UAE), KW (Kuwait).
 */

import { z } from "zod";
import type { PropertyType, PropertyPurpose, ValuationMethod } from "../context/types";

// ── Argument schemas ──────────────────────────────────────────────────────────

export const intakePropertyArgs = z.object({
  rawText: z.string().min(10).max(3000),
  lang: z.enum(["ar", "en"]).default("en"),
});

export const findComparablesArgs = z.object({
  locationCity: z.string().min(1),
  locationDistrict: z.string().optional(),
  propertyType: z.enum([
    "residential_apartment", "residential_villa",
    "commercial_office", "commercial_retail",
    "industrial_warehouse", "land",
  ]),
  areaSqm: z.number().min(1),
  jurisdiction: z.enum(["EG", "SA", "AE", "KW", "OTHER"]),
  maxResults: z.number().min(1).max(20).default(5),
  // F-031: Require grounded search results with source URLs
  grounded_search_query: z.string().min(10).describe("Query used for grounded_search to find comparables"),
  source_verification_required: z.literal(true).describe("Enforces that all comps must have verified source URLs"),
});

export const computeCmaValueArgs = z.object({
  targetAreaSqm: z.number().min(1),
  targetFloor: z.number().int().min(0).optional(),
  targetAgeYears: z.number().min(0),
  targetFeatures: z.array(z.string()),
  comparables: z.array(
    z.object({
      id: z.string(),
      transactionPriceLCU: z.number().min(0),
      areaSqm: z.number().min(1),
      floor: z.number().int().min(0).optional(),
      ageYears: z.number().min(0),
      features: z.array(z.string()),
      transactionDate: z.string().datetime(),
      sourceUrl: z.string().url(),
      groundingStatus: z.enum(["grounded", "unverified", "quarantined"]),
    })
  ).min(1).max(20),
  currency: z.string().default("EGP"),
});

export const computeCapRateValueArgs = z.object({
  annualNetOperatingIncome: z.number().min(0),  // NOI = gross rent - vacancy - operating expenses
  marketCapRate: z.number().min(0.01).max(0.5), // e.g. 0.07 = 7%
  capRateSourceUrl: z.string().url(),
  capRateGroundingStatus: z.enum(["grounded", "unverified", "quarantined"]),
  currency: z.string().default("EGP"),
});

export const computeDcfValueArgs = z.object({
  annualCashFlows: z.array(z.number()).min(1).max(30), // year 1..N
  discountRate: z.number().min(0.01).max(0.5),         // WACC
  terminalCapRate: z.number().min(0.01).max(0.5),      // terminal cap rate year N+1
  currency: z.string().default("EGP"),
});

export const computeReplacementCostArgs = z.object({
  areaSqm: z.number().min(1),
  constructionCostPerSqm: z.number().min(0),
  landValue: z.number().min(0),
  depreciationRatePerYear: z.number().min(0).max(0.1), // e.g. 0.02 = 2%/year
  ageYears: z.number().min(0),
  currency: z.string().default("EGP"),
});

export const aggregateValuationArgs = z.object({
  propertyId: z.string().uuid(),
  currency: z.string().default("EGP"),
  cma: z.object({ mid: z.number().positive() }).optional(),
  capRate: z.object({ mid: z.number().positive() }).optional(),
  dcf: z.object({ mid: z.number().positive() }).optional(),
  cost: z.object({ mid: z.number().positive() }).optional(),
}).refine(
  (args) => [args.cma, args.capRate, args.dcf, args.cost].some((method) => method !== undefined),
  { message: "At least one valuation method with a positive value is required" },
);

export const assessInvestmentRiskArgs = z.object({
  propertyType: z.enum([
    "residential_apartment", "residential_villa",
    "commercial_office", "commercial_retail",
    "industrial_warehouse", "land",
  ]),
  jurisdiction: z.enum(["EG", "SA", "AE", "KW", "OTHER"]),
  ageYears: z.number().min(0),
  purpose: z.enum(["own_use", "investment", "development"]),
  occupancyRate: z.number().min(0).max(1).optional(),
  tenantConcentration: z.number().min(0).max(1).optional(), // fraction from top tenant
  locationTier: z.enum(["prime", "secondary", "emerging"]).default("secondary"),
});

// ── Result types ──────────────────────────────────────────────────────────────

// F-031: Comparable Finding Result with Source Verification
export interface FindComparablesResult {
  comps: ComparableTransaction[];
  sources: string[]; // All source URLs
  query_used: string;
  total_found: number;
  verified_count: number;
  unverified_count: number;
  warning?: string; // Set if insufficient verified comps
}

export interface ComparableTransaction {
  id: string;
  pricePerSqm: number;
  transactionPriceLCU: number;
  areaSqm: number;
  ageYears: number;
  transactionDate: string;
  sourceUrl: string;
  groundingStatus: "grounded" | "unverified" | "quarantined";
  adjustmentFactor: number;  // applied to account for feature differences
}

export interface CmaResult {
  pricePerSqmMid: number;
  valueLow: number;
  valueMid: number;
  valueHigh: number;
  currency: string;
  comparablesUsed: number;
  comparablesDropped: number;  // quarantined sources dropped
  confidence: "low" | "medium" | "high";
  adjustmentFactors: string[];
  computedAt: string;
}

export interface CapRateResult {
  value: number;
  capRateApplied: number;
  noi: number;
  currency: string;
  confidence: "low" | "medium" | "high";
  warning?: string;  // set when grounding is not "grounded"
  computedAt: string;
}

export interface DcfResult {
  npv: number;
  irr: number | null;
  terminalValue: number;
  currency: string;
  yearlyTable: Array<{
    year: number;
    cashFlow: number;
    discountedCashFlow: number;
    cumulativePv: number;
  }>;
  confidence: "low" | "medium" | "high";
  computedAt: string;
}

export interface ReplacementCostResult {
  constructionValue: number;
  landValue: number;
  totalReplacementCost: number;
  depreciation: number;
  depreciatedValue: number;
  currency: string;
  computedAt: string;
}

export interface AggregatedValuation {
  propertyId: string;
  low: number;
  mid: number;
  high: number;
  currency: string;
  confidence: "low" | "medium" | "high";
  primaryMethod: ValuationMethod;
  methodsAgreed: number;
  methodBreakdown: Partial<Record<ValuationMethod, number>>;
  computedAt: string;
}

export interface InvestmentRiskResult {
  riskScore: number;        // 0–100 (100 = highest risk)
  riskLevel: "low" | "medium" | "high" | "very_high";
  riskFactors: Array<{ factor: string; weight: number; score: number }>;
  mitigants: string[];
  computedAt: string;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function confidenceFromSpread(low: number, high: number, mid: number): "low" | "medium" | "high" {
  if (mid === 0) return "low";
  const spread = (high - low) / mid;
  if (spread < 0.1) return "high";
  if (spread < 0.25) return "medium";
  return "low";
}

function irrNewtonRaphson(cashFlows: number[]): number | null {
  const hasPos = cashFlows.some((c) => c > 0);
  const hasNeg = cashFlows.some((c) => c < 0);
  if (!hasPos || !hasNeg) return null;

  let r = 0.1;
  for (let i = 0; i < 100; i++) {
    let npvR = 0;
    let dnpvR = 0;
    cashFlows.forEach((cf, t) => {
      const denom = Math.pow(1 + r, t);
      npvR += cf / denom;
      dnpvR -= (t * cf) / (denom * (1 + r));
    });
    if (Math.abs(dnpvR) < 1e-12) break;
    const rNew = r - npvR / dnpvR;
    if (Math.abs(rNew - r) < 1e-8) { r = rNew; break; }
    r = rNew;
  }
  return Math.round(r * 10000) / 10000;
}

// ── Tool implementations ──────────────────────────────────────────────────────

/**
 * Comparable Market Analysis — price per sqm from recent comparable sales.
 * Quarantined (unverified) comparables are dropped before computation.
 */
export function computeCmaValue(
  args: z.infer<typeof computeCmaValueArgs>
): CmaResult {
  const validComps = args.comparables.filter(
    (c) => c.groundingStatus === "grounded"
  );
  const droppedCount = args.comparables.length - validComps.length;

  if (validComps.length === 0) {
    return {
      pricePerSqmMid: 0,
      valueLow: 0, valueMid: 0, valueHigh: 0,
      currency: args.currency,
      comparablesUsed: 0,
      comparablesDropped: droppedCount,
      confidence: "low",
      adjustmentFactors: ["No grounded comparables — insufficient evidence"],
      computedAt: new Date().toISOString(),
    };
  }

  const pricesPerSqm = validComps.map((c) => {
    // Floor adjustment: +1% per floor above ground, up to 10%
    const floorAdj =
      c.floor !== undefined && args.targetFloor !== undefined
        ? 1 + Math.min(0.1, Math.abs(args.targetFloor - c.floor) * 0.01)
        : 1;

    // Age adjustment: -0.5% per year difference
    const ageAdj =
      1 - Math.abs(args.targetAgeYears - c.ageYears) * 0.005;

    // Feature adjustment: +2% per shared feature
    const sharedFeatures = args.targetFeatures.filter((f) =>
      c.features.includes(f)
    ).length;
    const featureAdj = 1 + sharedFeatures * 0.02;

    const rawPpm = c.transactionPriceLCU / c.areaSqm;
    return rawPpm * floorAdj * Math.max(0.8, ageAdj) * featureAdj;
  });

  pricesPerSqm.sort((a, b) => a - b);

  const mid =
    pricesPerSqm.reduce((s, x) => s + x, 0) / pricesPerSqm.length;
  const low = pricesPerSqm[0];
  const high = pricesPerSqm[pricesPerSqm.length - 1];

  const adjustmentFactors = [
    `Floor adjustment applied`,
    `Age adjustment applied (-0.5%/year difference)`,
    `Feature overlap adjustment applied (+2% per shared feature)`,
    droppedCount > 0
      ? `${droppedCount} unverified/quarantined comparable(s) excluded`
      : "All comparables grounded",
  ];

  return {
    pricePerSqmMid: Math.round(mid * 100) / 100,
    valueLow: Math.round(low * args.targetAreaSqm),
    valueMid: Math.round(mid * args.targetAreaSqm),
    valueHigh: Math.round(high * args.targetAreaSqm),
    currency: args.currency,
    comparablesUsed: validComps.length,
    comparablesDropped: droppedCount,
    confidence:
      validComps.length >= 3
        ? confidenceFromSpread(low * args.targetAreaSqm, high * args.targetAreaSqm, mid * args.targetAreaSqm)
        : "low",
    adjustmentFactors,
    computedAt: new Date().toISOString(),
  };
}

/** Income approach: Value = NOI / Cap Rate. */
export function computeCapRateValue(
  args: z.infer<typeof computeCapRateValueArgs>
): CapRateResult {
  const value = args.annualNetOperatingIncome / args.marketCapRate;
  const rangeFactor = 0.1; // ±10% range for cap rate uncertainty
  const low = value * (1 - rangeFactor);
  const high = value * (1 + rangeFactor);

  const confidence =
    args.capRateGroundingStatus === "grounded" ? "medium" : "low";

  return {
    value: Math.round(value * 100) / 100,
    capRateApplied: args.marketCapRate,
    noi: args.annualNetOperatingIncome,
    currency: args.currency,
    confidence,
    warning:
      args.capRateGroundingStatus !== "grounded"
        ? `Cap rate source not fully grounded (${args.capRateGroundingStatus}) — treat as indicative only`
        : undefined,
    computedAt: new Date().toISOString(),
  };
}

/** DCF valuation: discount annual cash flows + terminal value. */
export function computeDcfValue(
  args: z.infer<typeof computeDcfValueArgs>
): DcfResult {
  const lastCf = args.annualCashFlows[args.annualCashFlows.length - 1];
  const terminalValue = lastCf / args.terminalCapRate;

  let cumulativePv = 0;
  const yearlyTable = args.annualCashFlows.map((cf, idx) => {
    const year = idx + 1;
    const df = Math.pow(1 + args.discountRate, year);
    // Add terminal value to last year
    const totalCf = year === args.annualCashFlows.length ? cf + terminalValue : cf;
    const discounted = totalCf / df;
    cumulativePv += discounted;
    return {
      year,
      cashFlow: Math.round(cf * 100) / 100,
      discountedCashFlow: Math.round(discounted * 100) / 100,
      cumulativePv: Math.round(cumulativePv * 100) / 100,
    };
  });

  const npv = cumulativePv;
  const irr = irrNewtonRaphson([-npv, ...args.annualCashFlows]);

  return {
    npv: Math.round(npv * 100) / 100,
    irr,
    terminalValue: Math.round(terminalValue * 100) / 100,
    currency: args.currency,
    yearlyTable,
    confidence: args.annualCashFlows.length >= 5 ? "medium" : "low",
    computedAt: new Date().toISOString(),
  };
}

/** Cost approach: land + replacement cost - depreciation. */
export function computeReplacementCost(
  args: z.infer<typeof computeReplacementCostArgs>
): ReplacementCostResult {
  const constructionValue = args.areaSqm * args.constructionCostPerSqm;
  const depreciation = constructionValue * args.depreciationRatePerYear * args.ageYears;
  const depreciatedValue = Math.max(0, constructionValue - depreciation) + args.landValue;

  return {
    constructionValue: Math.round(constructionValue * 100) / 100,
    landValue: Math.round(args.landValue * 100) / 100,
    totalReplacementCost: Math.round((constructionValue + args.landValue) * 100) / 100,
    depreciation: Math.round(depreciation * 100) / 100,
    depreciatedValue: Math.round(depreciatedValue * 100) / 100,
    currency: args.currency,
    computedAt: new Date().toISOString(),
  };
}

/**
 * Aggregates multiple valuation methods into a single range.
 * Confidence "high" only when ≥ 2 methods agree within 15%.
 */
export function aggregateValuation(
  args: z.infer<typeof aggregateValuationArgs>
): AggregatedValuation {
  const methodBreakdown: Partial<Record<ValuationMethod, number>> = {};
  const values: number[] = [];

  if (args.cma?.mid) { methodBreakdown["cma"] = args.cma.mid; values.push(args.cma.mid); }
  if (args.capRate?.mid) { methodBreakdown["income_cap_rate"] = args.capRate.mid; values.push(args.capRate.mid); }
  if (args.dcf?.mid) { methodBreakdown["dcf"] = args.dcf.mid; values.push(args.dcf.mid); }
  if (args.cost?.mid) { methodBreakdown["cost"] = args.cost.mid; values.push(args.cost.mid); }

  if (values.length === 0) {
    throw new Error("aggregateValuation: at least one method value required");
  }

  values.sort((a, b) => a - b);
  const mid = values.reduce((s, x) => s + x, 0) / values.length;
  const low = values[0] * 0.9;
  const high = values[values.length - 1] * 1.1;

  // Count methods that agree within 15% of mid
  const methodsAgreed = values.filter(
    (v) => Math.abs(v - mid) / mid <= 0.15
  ).length;

  const confidence: AggregatedValuation["confidence"] =
    methodsAgreed >= 2 && values.length >= 2
      ? confidenceFromSpread(low, high, mid)
      : "low";

  // Primary method: CMA for residential, Cap Rate for investment, DCF for development
  const primaryMethod: ValuationMethod =
    args.cma?.mid
      ? "cma"
      : args.capRate?.mid
      ? "income_cap_rate"
      : args.dcf?.mid
      ? "dcf"
      : "cost";

  return {
    propertyId: args.propertyId,
    low: Math.round(low * 100) / 100,
    mid: Math.round(mid * 100) / 100,
    high: Math.round(high * 100) / 100,
    currency: args.currency,
    confidence,
    primaryMethod,
    methodsAgreed,
    methodBreakdown,
    computedAt: new Date().toISOString(),
  };
}

/** Multi-factor investment risk scoring (0 = safe, 100 = very risky). */
export function assessInvestmentRisk(
  args: z.infer<typeof assessInvestmentRiskArgs>
): InvestmentRiskResult {
  const factors: Array<{ factor: string; weight: number; score: number }> = [];

  // Age risk
  const ageScore = Math.min(100, args.ageYears * 2);
  factors.push({ factor: "Building Age", weight: 0.15, score: ageScore });

  // Property type liquidity
  const liquidityMap: Record<string, number> = {
    residential_apartment: 20,
    residential_villa: 30,
    commercial_office: 50,
    commercial_retail: 55,
    industrial_warehouse: 65,
    land: 40,
  };
  factors.push({
    factor: "Liquidity Risk",
    weight: 0.2,
    score: liquidityMap[args.propertyType] ?? 50,
  });

  // Location tier
  const locationMap = { prime: 10, secondary: 40, emerging: 70 };
  factors.push({
    factor: "Location Risk",
    weight: 0.25,
    score: locationMap[args.locationTier],
  });

  // Jurisdiction / regulatory risk
  const jurisdictionMap = { EG: 55, SA: 35, AE: 25, KW: 30, OTHER: 60 };
  factors.push({
    factor: "Regulatory Risk",
    weight: 0.2,
    score: jurisdictionMap[args.jurisdiction] ?? 60,
  });

  // Occupancy risk (investment properties only)
  if (args.purpose === "investment" && args.occupancyRate !== undefined) {
    const occupancyScore = Math.round((1 - args.occupancyRate) * 100);
    factors.push({ factor: "Occupancy Risk", weight: 0.1, score: occupancyScore });
  }

  // Tenant concentration risk
  if (args.tenantConcentration !== undefined) {
    const tenantScore = Math.round(args.tenantConcentration * 100);
    factors.push({ factor: "Tenant Concentration", weight: 0.1, score: tenantScore });
  }

  // Normalize weights
  const totalWeight = factors.reduce((s, f) => s + f.weight, 0);
  const riskScore = Math.round(
    factors.reduce((s, f) => s + (f.score * f.weight) / totalWeight, 0)
  );

  const riskLevel: InvestmentRiskResult["riskLevel"] =
    riskScore >= 70 ? "very_high" : riskScore >= 50 ? "high" : riskScore >= 30 ? "medium" : "low";

  const mitigants: string[] = [];
  if (args.locationTier === "prime") mitigants.push("Prime location supports liquidity");
  if (args.ageYears < 5) mitigants.push("New construction minimizes maintenance risk");
  if (args.jurisdiction === "AE") mitigants.push("UAE regulatory environment is investor-friendly");
  if (args.occupancyRate && args.occupancyRate > 0.9)
    mitigants.push("High occupancy reduces income risk");

  return {
    riskScore,
    riskLevel,
    riskFactors: factors,
    mitigants,
    computedAt: new Date().toISOString(),
  };
}
