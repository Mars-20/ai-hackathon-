import { describe, test, expect } from "vitest";
import {
  detectInputAmbiguities,
  generateMomTestProbes,
  shouldHaltForClarification,
} from "@/lib/assistant/interactive-dialogue";

describe("Interactive Dialogue & Socratic Clarification", () => {
  describe("detectInputAmbiguities", () => {
    test("detects vague ICP, missing geography, and missing pricing", () => {
      const report = detectInputAmbiguities("We want to build an AI platform for companies to save time");
      expect(report.is_ambiguous).toBe(true);
      expect(report.ambiguity_score).toBeGreaterThanOrEqual(0.6);
      expect(report.missing_parameters.some((p) => p.includes("Target Customer"))).toBe(true);
      expect(report.missing_parameters).toContain("Geographic & regulatory boundary unspecified");
      expect(report.missing_parameters).toContain("Monetization mechanism not stated");
      expect(report.diagnostic_questions.length).toBeGreaterThanOrEqual(2);
    });

    test("passes with low ambiguity when specifics are provided", () => {
      const report = detectInputAmbiguities(
        "B2B SaaS subscription for private dental clinics in Riyadh Saudi Arabia charging 500 SAR per month"
      );
      expect(report.ambiguity_score).toBeLessThan(0.4);
      expect(report.missing_parameters.length).toBe(0);
    });
  });

  describe("generateMomTestProbes", () => {
    test("generates past-behavior questions and pricing probes", () => {
      const probes = generateMomTestProbes("AI diagnostic tool for radiology");
      expect(probes.length).toBeGreaterThanOrEqual(3);
      expect(probes.some((p) => p.includes("كيف يقوم العميل المستهدف بحل هذه المشكلة اليوم"))).toBe(true);
      expect(probes.some((p) => p.includes("Excel"))).toBe(true);
    });
  });

  describe("shouldHaltForClarification", () => {
    test("halts agent execution when ambiguity is severe", () => {
      const vagueReport = detectInputAmbiguities("Help me make a billion dollar business with AI");
      expect(shouldHaltForClarification(vagueReport)).toBe(true);
    });

    test("allows autonomous execution when scope is well-defined", () => {
      const clearReport = detectInputAmbiguities(
        "Validate clinic scheduling software in Egypt for dental clinics charging 1000 EGP per month subscription"
      );
      expect(shouldHaltForClarification(clearReport)).toBe(false);
    });
  });
});
