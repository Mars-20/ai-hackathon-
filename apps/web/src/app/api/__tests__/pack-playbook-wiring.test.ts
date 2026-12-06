import { describe, test, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Pack playbook wiring (static integration):
// the agent POST pipeline must be able to run ONE Skill Pack's playbook per
// request, and only for the pack's own skill calls. A full POST run needs
// live AI keys, so this locks the wiring statically — the pack's playbook must
// reach the skill calls, and must NOT reach the Verifier or the tool/search
// calls (the Verifier is the platform-controlled anti-hallucination gate and
// can never be loosened by a pack).

const routeSrc = readFileSync(join(__dirname, "..", "agent", "route.ts"), "utf8");

const SKILL_PROMPTS = [
  "You are the startup-intake skill for a Validation Copilot.",
  "You are the assumption-mapping skill for a Validation Copilot.",
  "You are the icp-sizing skill for a Validation Copilot.",
  "You are the market-sizing synthesizer for a Validation Copilot.",
  "You are the lead-gate relevance judge for a Validation Copilot.",
  "You are the experiment-designer and survey-designer skill for a Validation Copilot.",
  "You are the response-analyzer skill for a Validation Copilot.",
  "You are the decision-memo skill for a Validation Copilot.",
  "You are the investor-readiness skill for a Validation Copilot.",
] as const;

describe("pack playbook wiring (static integration)", () => {
  test("the request body carries an optional packPlaybookPath", () => {
    expect(routeSrc).toContain("rawBody.packPlaybookPath");
    expect(routeSrc).toContain("resolvePackPlaybookScope(rawBody.packPlaybookPath)");
    expect(routeSrc).toContain("runWithPackPlaybookScope(packPlaybookScope");
  });

  test("the resolved playbook is composed into the skill system instruction", () => {
    expect(routeSrc).toMatch(
      /composePackSystemInstruction\(systemPrompt,\s*getActivePackPlaybookScope\(\),\s*skillName\)/,
    );
  });

  test("every skill call opts into the pack playbook", () => {
    const markers = routeSrc.match(/usePackPlaybook: true,/g) ?? [];
    expect(markers).toHaveLength(SKILL_PROMPTS.length);

    const lines = routeSrc.split(/\r?\n/);
    for (const prompt of SKILL_PROMPTS) {
      const lineIndex = lines.findIndex((line) => line.includes(prompt));
      expect(lineIndex, `skill prompt not found: ${prompt}`).toBeGreaterThan(-1);
      expect(lines[lineIndex]).toContain("systemPrompt:");

      // The opt-in belongs to this skill call; optional arguments may sit
      // between systemPrompt and usePackPlaybook.
      expect(lines.slice(lineIndex, lineIndex + 8).join("\n")).toMatch(
        /usePackPlaybook:\s*true,/,
      );
    }
  });

  test("the Verifier keeps the platform-controlled system prompt", () => {
    const verifierIndex = routeSrc.indexOf("You are the Verifier for a Validation Copilot.");
    expect(verifierIndex).toBeGreaterThan(-1);

    const verifierRegion = routeSrc.slice(verifierIndex);
    expect(verifierRegion).not.toContain("usePackPlaybook");
  });

  test("the tool and search calls keep the platform-controlled system prompt", () => {
    const searchStart = routeSrc.indexOf("const exaText = await callAIWithFallback(");
    const firstSkillMarker = routeSrc.indexOf("usePackPlaybook: true,");
    expect(searchStart).toBeGreaterThan(-1);
    expect(firstSkillMarker).toBeGreaterThan(searchStart);

    const searchRegion = routeSrc.slice(searchStart, firstSkillMarker);
    expect(searchRegion).toContain("const groundedText = await callAIWithFallback(");
    expect(searchRegion).not.toContain("usePackPlaybook");
  });

  test("the pack playbook is opt-in, never the default", () => {
    expect(routeSrc).toContain("usePackPlaybook = false,");
    expect(routeSrc).toContain("usePackPlaybook?: boolean;");
  });
});
