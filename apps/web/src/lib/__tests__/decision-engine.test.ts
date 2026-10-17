import { describe, test, expect } from "vitest";
import {
  classifyEvidenceRung,
  calculateRacs,
  detectFounderBias,
  evaluateAgentDecision,
  type ScoredEvidenceSignal,
  type EvaluatedAssumption,
} from "@/lib/assistant/decision-engine";

describe("Decision Engine & Bayesian Governance", () => {
  describe("classifyEvidenceRung (Commitment Ladder)", () => {
    test("classifies financial deposits as Rung 5", () => {
      expect(classifyEvidenceRung("deposit", "Customer paid $500 advance deposit")).toBe(5);
      expect(classifyEvidenceRung("contract", "Signed annual pilot invoice")).toBe(5);
    });

    test("classifies letters of intent & shared data as Rung 4", () => {
      expect(classifyEvidenceRung("loi", "Hospital signed letter of intent")).toBe(4);
      expect(classifyEvidenceRung("contact", "Shared private workflow data and contact of CFO")).toBe(4);
    });

    test("classifies customer discovery interviews as Rung 3", () => {
      expect(classifyEvidenceRung("interview", "Completed 45m screen share demo session")).toBe(3);
    });

    test("classifies hypothetical intent as Rung 2", () => {
      expect(classifyEvidenceRung("survey", "User answered they would buy this if priced under $50")).toBe(2);
    });

    test("classifies compliments and vague opinions as Rung 1", () => {
      expect(classifyEvidenceRung("feedback", "Loved the idea, looks very promising")).toBe(1);
    });
  });

  describe("calculateRacs (Risk-Adjusted Confidence Score)", () => {
    test("calculates high confidence when sample size >= 30 and Rung 4+ commitments exist", () => {
      const evidence: ScoredEvidenceSignal[] = [
        { claim: "Paid deposit", rung: 5, source_type: "contract", grounded: true },
        { claim: "Signed LOI", rung: 4, source_type: "loi", grounded: true },
      ];
      const assumptions: EvaluatedAssumption[] = [
        { id: "a1", statement: "Problem is painful", risk_level: "critical", status: "validated" },
      ];
      const racs = calculateRacs(evidence, 35, assumptions);
      expect(racs.score).toBeGreaterThanOrEqual(0.75);
      expect(racs.confidence).toBe("high");
    });

    test("returns insufficient confidence when sample size is low and evidence is ungrounded", () => {
      const evidence: ScoredEvidenceSignal[] = [
        { claim: "Vague praise", rung: 1, source_type: "opinion", grounded: false },
      ];
      const assumptions: EvaluatedAssumption[] = [
        { id: "a1", statement: "Problem is painful", risk_level: "critical", status: "untested" },
      ];
      const racs = calculateRacs(evidence, 2, assumptions);
      expect(racs.score).toBeLessThan(0.25);
      expect(racs.confidence).toBe("insufficient");
    });
  });

  describe("detectFounderBias", () => {
    test("detects compliment bias and universal praise", () => {
      const warnings = detectFounderBias("Everyone loves this idea, we talked to 10 friends!");
      expect(warnings.length).toBeGreaterThan(0);
      expect(warnings[0]).toContain("Compliment Bias");
    });

    test("detects competitor blindness", () => {
      const warnings = detectFounderBias("There is no competition in this space, we are first in the world");
      expect(warnings.length).toBeGreaterThan(0);
      expect(warnings[0]).toContain("Competitor Blindness");
    });
  });

  describe("evaluateAgentDecision", () => {
    test("enforces STOP verdict when critical assumption is invalidated (Kill-Zone Gate)", () => {
      const evidence: ScoredEvidenceSignal[] = [
        { claim: "No willingness to pay", rung: 3, source_type: "interview", grounded: true },
      ];
      const assumptions: EvaluatedAssumption[] = [
        { id: "a1", statement: "Clinics will pay $500/mo", risk_level: "critical", status: "invalidated" },
      ];
      const decision = evaluateAgentDecision({
        startupName: "ClinicAI",
        evidence,
        sampleSize: 15,
        assumptions,
        proposedVerdict: "go",
      });

      expect(decision.verdict).toBe("stop");
      expect(decision.decision_type).toBe("type_1_irreversible");
      expect(decision.requires_user_confirmation).toBe(true);
      expect(decision.fatal_flaws.length).toBeGreaterThan(0);
    });

    test("approves GO verdict only when Rung 4+ commitments and high RACS are present", () => {
      const evidence: ScoredEvidenceSignal[] = [
        { claim: "Hospital A signed LOI", rung: 4, source_type: "loi", grounded: true },
        { claim: "Clinic B paid deposit", rung: 5, source_type: "contract", grounded: true },
        { claim: "Clinic C signed pre-order", rung: 5, source_type: "contract", grounded: true },
      ];
      const assumptions: EvaluatedAssumption[] = [
        { id: "a1", statement: "Core pain is validated", risk_level: "critical", status: "validated" },
      ];
      const decision = evaluateAgentDecision({
        startupName: "HealthTech",
        evidence,
        sampleSize: 25,
        assumptions,
        proposedVerdict: "go",
      });

      expect(decision.verdict).toBe("go");
      expect(decision.positive_signals.length).toBeGreaterThan(0);
    });
  });
});
