import { describe, test, expect } from "vitest";
import {
  inspectContextDrift,
  enforceClaimGrounding,
  type ContextAnchor,
} from "@/lib/assistant/anti-drift-guard";

describe("Anti-Drift Guard & Hallucination Interceptor", () => {
  const saudiClinicAnchor: ContextAnchor = {
    name: "Tebby Care",
    domain: "HealthTech / Clinic Management",
    target_customer: "Private dental & outpatient clinics with 3-10 doctors",
    geography: "Saudi Arabia (KSA)",
    stage: "Problem Validation",
  };

  describe("inspectContextDrift", () => {
    test("detects geographic drift when analysis jumps to foreign regimes", () => {
      const driftedText = "We should immediately ensure NHS Trust procurement and FDA 510k compliance in US healthcare.";
      const result = inspectContextDrift(driftedText, saudiClinicAnchor);
      expect(result.has_drift).toBe(true);
      expect(result.drift_reasons.some((r) => r.includes("Geographic Scope Drift"))).toBe(true);
      expect(result.anchored_scope_reminder).toContain("Tebby Care");
    });

    test("detects stage drift when early-stage startup is pushed into late-stage scaling", () => {
      const driftedText = "We need an IPO readiness audit and Series B expansion across multinational holding companies.";
      const result = inspectContextDrift(driftedText, saudiClinicAnchor);
      expect(result.has_drift).toBe(true);
      expect(result.drift_reasons.some((r) => r.includes("Stage Drift"))).toBe(true);
    });

    test("passes clean anchored text without drift warnings", () => {
      const anchoredText = "Interviewing 10 private dental clinics in Riyadh to test their monthly appointment scheduling bottlenecks under PDPL.";
      const result = inspectContextDrift(anchoredText, saudiClinicAnchor);
      expect(result.has_drift).toBe(false);
      expect(result.drift_reasons.length).toBe(0);
    });
  });

  describe("enforceClaimGrounding (Zero-Tolerance Hallucination Check)", () => {
    test("intercepts ungrounded market size numbers and marks them as hypotheses", () => {
      const text = "The global dental clinic market is worth $18.5 Billion and growing 14% yearly.";
      const result = enforceClaimGrounding(text, []);
      expect(result.is_valid).toBe(false);
      expect(result.unsupported_claims.length).toBeGreaterThan(0);
      expect(result.sanitized_output).toContain("Unverified Hypothesis");
    });

    test("passes grounded claims when evidence with valid URL is provided", () => {
      const text = "Saudi dental clinic software spend reached 450M SAR according to industry statistics.";
      const evidence = [
        {
          claim: "Saudi dental clinic software spend reached 450M SAR in recent health ministry report",
          source_url: "https://moh.gov.sa/reports/2026",
          grounding_status: "grounded",
        },
      ];
      const result = enforceClaimGrounding(text, evidence);
      expect(result.is_valid).toBe(true);
      expect(result.unsupported_claims.length).toBe(0);
      expect(result.grounded_claims.length).toBeGreaterThan(0);
    });
  });
});
