import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const src = readFileSync(
  new URL("../../app/api/agent/route.ts", import.meta.url), "utf8");

describe("phase_skipped emission (review focus 3)", () => {
  it("emits frames in the investor_readiness bypass region", () => {
    const gate = src.indexOf("if (shouldRunInvestorReadiness(decision.verdict))");
    expect(gate).toBeGreaterThan(0);
    const region = src.slice(gate, gate + 4000);
    expect(region).toContain('type: "phase_skipped"');
    expect(region).toContain('phase: "investor_readiness"');
    expect(region).toContain('investor_readiness: "skipped"');
  });
});
