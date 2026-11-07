import { describe, test, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { AgentInput, SessionPhase } from "@/lib/types";
import {
  detectInputAmbiguities,
  shouldHaltForClarification,
} from "@/lib/assistant/interactive-dialogue";

const routeSrc = fs.readFileSync(
  path.resolve(process.cwd(), "src/app/api/agent/route.ts"),
  "utf8"
);

describe("Clarification Phase (spec 2026-10-22-clarification-phase-design)", () => {
  describe("RF5 — Router flag triggers clarification", () => {
    test("vague idea missing ICP/geo/pricing → ambiguity >= 0.6 → halt", () => {
      const report = detectInputAmbiguities("We want to build an AI platform for companies to save time");
      expect(report.is_ambiguous).toBe(true);
      expect(report.ambiguity_score).toBeGreaterThanOrEqual(0.6);
      expect(shouldHaltForClarification(report)).toBe(true);
    });

    test("clear idea with specifics → low ambiguity → no halt", () => {
      const report = detectInputAmbiguities(
        "B2B SaaS subscription for private dental clinics in Riyadh Saudi Arabia charging 500 SAR per month"
      );
      expect(report.ambiguity_score).toBeLessThan(0.6);
      expect(shouldHaltForClarification(report)).toBe(false);
    });
  });

  describe("RF1 — Planner question cap ≤5", () => {
    test("generateClarificationQuestions exists and caps at 5 via slice(0,5)", () => {
      expect(routeSrc).toMatch(/async function generateClarificationQuestions/);
      expect(routeSrc).toMatch(/\.slice\(0,\s*5\)/);
    });

    test("generateClarificationQuestions fails soft to empty array on error", () => {
      expect(routeSrc).toMatch(/return \[\];/);
      const retIdx = routeSrc.indexOf("return [];");
      const catchIdx = routeSrc.indexOf("catch", retIdx);
      expect(catchIdx).toBeGreaterThan(retIdx);
    });
  });

  describe("RF2 — Early pause: clarification_needed SSE, stream ends", () => {
    test("route emits clarification_needed SSE event type", () => {
      expect(routeSrc).toMatch(/"clarification_needed"/);
    });

    test("route returns early after clarification_needed (stream ends)", () => {
      expect(routeSrc).toMatch(/clarification_needed.*questions.*trace.*\}\s*\);?\s*\n\s*return;/);
    });

    test("clarification_needed path requires no clarification_answers in body", () => {
      expect(routeSrc).toMatch(/body\.clarification_answers/);
    });
  });

  describe("RF3 — Answer merge into idea", () => {
    test("answers merged into idea with Arabic label", () => {
      expect(routeSrc).toMatch(/إجابات التوضيح/);
    });

    test("merged idea flows to runIntakeSkill as effectiveIdea", () => {
      expect(routeSrc).toMatch(/runIntakeSkill\(effectiveIdea/);
    });

    test("effectiveIdea defaults to original idea", () => {
      expect(routeSrc).toMatch(/let effectiveIdea = idea;/);
    });
  });

  describe("RF4 — Continuity Layer storage with fail-soft", () => {
    test("Q&A stored in continuity_memory with clarification tag", () => {
      expect(routeSrc).toMatch(/tags:\s*\["clarification"\]/);
      expect(routeSrc).toMatch(/createServerContinuityLayer\(supabase\)/);
    });

    test("storage throw is fail-soft (try/catch, trace warning, run continues)", () => {
      expect(routeSrc).toMatch(/continuity storage failed for clarification Q&A/);
      // The catch records a trace warning and does not rethrow — stream continues.
      const storeIdx = routeSrc.indexOf("createServerContinuityLayer(supabase)");
      const catchIdx = routeSrc.indexOf("} catch (storageErr)", storeIdx);
      expect(storeIdx).toBeGreaterThan(-1);
      expect(catchIdx).toBeGreaterThan(storeIdx);
      const catchBody = routeSrc.slice(catchIdx, routeSrc.indexOf("}", catchIdx));
      expect(catchBody).not.toMatch(/throw/);
    });
  });

  describe("Types — AgentInput & SessionPhase", () => {
    test("AgentInput has clarification_answers?: string[]", () => {
      const typesSrc = fs.readFileSync(
        path.resolve(process.cwd(), "src/lib/types.ts"),
        "utf8"
      );
      expect(typesSrc).toMatch(/clarification_answers\?: string\[\]/);
    });

    test("SessionPhase includes clarification_needed", () => {
      const typesSrc = fs.readFileSync(
        path.resolve(process.cwd(), "src/lib/types.ts"),
        "utf8"
      );
      expect(typesSrc).toMatch(/"clarification_needed"/);
    });

    test("AgentInput interface is well-formed", () => {
      const input: AgentInput = { idea: "test idea" };
      expect(input.idea).toBe("test idea");
      // clarification_answers is optional — valid to omit
      expect(input.clarification_answers).toBeUndefined();
    });

    test("clarification_needed is a valid SessionPhase", () => {
      const phase: SessionPhase = "clarification_needed";
      expect(phase).toBe("clarification_needed");
    });
  });
});
