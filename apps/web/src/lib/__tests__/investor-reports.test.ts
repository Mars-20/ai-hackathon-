import { describe, test, expect } from "vitest";
import {
  deriveInvestorUpdate,
  deriveIcMemo,
  deriveOnePager,
  deriveCompleteInvestorSuite,
  type ReportStartup,
  type ReportDecision,
} from "@/lib/reports";
import type { InvestorScorecard } from "@/lib/types";

const mockScorecard: InvestorScorecard = {
  signals: [
    { key: "team", score_1_10: 9, note: "Exceptional technical & domain team" },
    { key: "market", score_1_10: 8, note: "Large growing vertical" },
    { key: "product", score_1_10: 9, note: "Proprietary agentic pipeline" },
    { key: "business_model", score_1_10: 8, note: "High-margin B2B SaaS" },
  ],
  overall_1_10: 8.5,
  verdict_fit: "fundable",
  top_gaps: ["GTM outbound pipeline needs scaling", "Early stage pipeline churn"],
};

const mockStartup: ReportStartup = {
  id: "startup-101",
  name: "HealthScale AI",
  one_liner: "Autonomous patient triage and clinical operations for MENA hospitals",
  domain: "Digital Health / HealthTech",
  stage: "seed",
  created_at: "2026-03-10T12:00:00.000Z",
  decisions: [
    {
      id: "dec-1",
      verdict: "go",
      confidence: "high",
      rationale: "Validated hospital procurement willingness with $25k ACV",
      next_experiment: "Close 3 paid pilots with Cairo private hospital chains",
      sample_size: 45,
      scorecard: mockScorecard,
      created_at: "2026-03-15T14:30:00.000Z",
    },
  ],
  assumptions: [
    {
      id: "assump-1",
      statement: "Private hospitals waste 20% of operational capacity on intake bottlenecks",
      category: "problem",
      risk_level: "critical",
      status: "validated",
    },
    {
      id: "assump-2",
      statement: "Hospital CIOs will approve cloud-based triage under PDPL regulations",
      category: "regulatory",
      risk_level: "high",
      status: "testing",
    },
  ],
  evidence: [
    {
      id: "ev-1",
      claim: "4 out of 5 interviewed hospital directors expressed urgency to automate intake",
      strength: "strong",
      evidence_type: "interview",
      source_type: "customer_interview",
      grounding_status: "verified",
    },
    {
      id: "ev-2",
      claim: "Competitor response latency averages 45 minutes; prototype averages 90 seconds",
      strength: "strong",
      evidence_type: "benchmark",
      source_type: "teardown",
      grounding_status: "verified",
    },
  ],
  experiments: [
    {
      id: "exp-1",
      type: "customer_interview",
      status: "completed",
      design: {
        title: "Hospital CIO Willingness-To-Pay Validation",
        target_sample_size: 10,
      },
      created_at: "2026-03-11T10:00:00.000Z",
    },
  ],
};

describe("Investor Reports Suite Pure Helpers", () => {
  describe("deriveInvestorUpdate (YC / Carta Standard)", () => {
    test("derives valid vital signs, runway, and zero cash date", () => {
      const update = deriveInvestorUpdate(mockStartup, mockStartup.decisions![0]);
      expect(update.period).toBeDefined();
      expect(update.vital_signs.cash_in_bank).toBeGreaterThan(0);
      expect(update.vital_signs.monthly_burn).toBeGreaterThan(0);
      expect(update.vital_signs.runway_months).toBeGreaterThan(0);
      expect(update.vital_signs.zero_cash_date).toBeDefined();
    });

    test("includes grounded highlights and radical transparency lowlights", () => {
      const update = deriveInvestorUpdate(mockStartup, mockStartup.decisions![0]);
      expect(update.highlights.length).toBeGreaterThan(0);
      expect(update.highlights.some((h) => h.includes("GO") || h.includes("Validation"))).toBe(true);
      expect(update.lowlights.length).toBeGreaterThan(0);
      expect(update.asks.length).toBeGreaterThan(0);
    });
  });

  describe("deriveIcMemo (Sequoia Capital Standard)", () => {
    test("synthesizes 10-section institutional memo fields", () => {
      const memo = deriveIcMemo(mockStartup, mockStartup.decisions![0]);
      expect(memo.thesis).toContain("HealthScale AI");
      expect(memo.problem_statement).toBeDefined();
      expect(memo.customer_evidence_quotes.length).toBeGreaterThan(0);
      expect(memo.market_sizing.tam).toBeDefined();
      expect(memo.market_sizing.sam).toBeDefined();
      expect(memo.market_sizing.som).toBeDefined();
      expect(memo.unit_economics.gross_margin_pct).toBeGreaterThanOrEqual(70);
      expect(memo.risks_mitigations.length).toBeGreaterThanOrEqual(2);
      expect(memo.financing_ask.target_amount).toBeGreaterThan(0);
    });
  });

  describe("deriveOnePager (Executive Teaser Standard)", () => {
    test("synthesizes high-impact 60-second executive summary", () => {
      const onePager = deriveOnePager(mockStartup, mockStartup.decisions![0]);
      expect(onePager.headline).toContain("HealthScale AI");
      expect(onePager.metrics_band).toHaveLength(4);
      expect(onePager.problem).toBeDefined();
      expect(onePager.solution).toBeDefined();
      expect(onePager.moat).toBeDefined();
      expect(onePager.team_highlights.length).toBeGreaterThan(0);
      expect(onePager.ask_summary).toBeDefined();
    });
  });

  describe("deriveCompleteInvestorSuite", () => {
    test("packages all three systems cleanly", () => {
      const suite = deriveCompleteInvestorSuite(mockStartup, mockStartup.decisions![0]);
      expect(suite.update).toBeDefined();
      expect(suite.ic_memo).toBeDefined();
      expect(suite.one_pager).toBeDefined();
    });

    test("handles sparse startup data with null/undefined fields without throwing", () => {
      const sparseStartup: ReportStartup = {
        id: "sparse-1",
        name: "Sparse Startup",
        stage: "",
        created_at: new Date().toISOString(),
        evidence: [{ id: "e1", claim: "", grounding_status: "verified" }],
        assumptions: [{ id: "a1", statement: "", risk_level: "high" }],
        decisions: [],
      };
      expect(() => deriveCompleteInvestorSuite(sparseStartup, null)).not.toThrow();
    });
  });
});
