/**
 * SkillLoader — DSH harness integration point.
 *
 * DSH uses the `skill` tool to load skill instructions by name.
 * This module maps skill names to their playbook paths so the agent
 * runtime can resolve them without scanning the filesystem.
 *
 * Pattern follows DSH's "1.3 Skills" section:
 *   > A skill is an instruction package, not a model-facing function.
 *   > `skill` is the catalog/loader tool that retrieves it.
 *
 * Adding a new skill: add one entry to SKILL_CATALOG. No other file changes.
 */

import { readFileSync } from "fs";
import { join } from "path";

// ── Catalog ───────────────────────────────────────────────────────────────────

type SkillEntry = {
  name: string;
  description: string;
  /** Relative to packages/skills/ */
  playbookPath: string;
  /** CompanyContext fields this skill reads — for dependency validation */
  readsContextFields: string[];
  /** CompanyContext fields this skill writes — for dependency validation */
  writesContextFields: string[];
};

const SKILL_CATALOG: readonly SkillEntry[] = [
  // ── Validation Copilot skills (existing) ────────────────────────────────
  {
    name: "startup-intake",
    description: "Extract structured startup profile from founder pitch text",
    playbookPath: "startup-intake/playbook.md",
    readsContextFields: [],
    writesContextFields: ["startupProfile"],
  },
  {
    name: "assumption-mapping",
    description: "Risk-rank desirability/viability/feasibility assumptions",
    playbookPath: "assumption-mapping/playbook.md",
    readsContextFields: ["startupProfile"],
    writesContextFields: ["rankedAssumptions", "riskyAssumption"],
  },
  {
    name: "market-research",
    description: "Grounded web research with citation or insufficient-evidence label",
    playbookPath: "market-research/playbook.md",
    readsContextFields: ["startupProfile", "rankedAssumptions"],
    writesContextFields: [],
  },
  {
    name: "survey-designer",
    description: "Design and validate customer discovery questions",
    playbookPath: "survey-designer/playbook.md",
    readsContextFields: ["startupProfile", "rankedAssumptions"],
    writesContextFields: [],
  },
  {
    name: "experiment-designer",
    description: "Design the cheapest test for the riskiest assumption",
    playbookPath: "experiment-designer/playbook.md",
    readsContextFields: ["startupProfile", "rankedAssumptions", "riskyAssumption"],
    writesContextFields: [],
  },
  {
    name: "response-analyzer",
    description: "Classify interview notes/CSV on the commitment ladder",
    playbookPath: "response-analyzer/playbook.md",
    readsContextFields: ["startupProfile"],
    writesContextFields: [],
  },
  {
    name: "decision-memo",
    description: "Go/Iterate/Stop/Test More verdict with RACS score",
    playbookPath: "decision-memo/playbook.md",
    readsContextFields: ["startupProfile", "rankedAssumptions"],
    writesContextFields: ["decisionMemo"],
  },
  // ── New agent skills ─────────────────────────────────────────────────────
  {
    name: "social-media-agent",
    description: "Brand voice, content calendar, engagement analysis, auto-replies",
    playbookPath: "social-media-agent/playbook.md",
    readsContextFields: [
      "startupProfile",
      "decisionMemo",
      "brandVoice",
      "platformMetrics",
      "audienceInsight",
      "conversionMetrics",
    ],
    writesContextFields: ["brandVoice", "platformMetrics", "audienceInsight"],
  },
  {
    name: "landing-page-agent",
    description: "Generate, audit, and optimize validation landing pages",
    playbookPath: "landing-page-agent/playbook.md",
    readsContextFields: [
      "startupProfile",
      "riskyAssumption",
      "decisionMemo",
      "brandVoice",
      "audienceInsight",
    ],
    writesContextFields: [
      "publishedLandingPage",
      "leadPipeline",
      "conversionMetrics",
    ],
  },
  {
    name: "hr-interview-agent",
    description: "Job descriptions, interview banks, scoring, offer letters",
    playbookPath: "hr-interview-agent/playbook.md",
    readsContextFields: [
      "startupProfile",
      "decisionMemo",
      "teamMembers",
      "openRoles",
    ],
    writesContextFields: [
      "openRoles",
      "hiringRubrics",
      "candidates",
      "teamMembers",
    ],
  },
] as const;

// ── Types ─────────────────────────────────────────────────────────────────────

export type SkillName = (typeof SKILL_CATALOG)[number]["name"];

export class SkillNotFoundError extends Error {
  constructor(name: string) {
    super(`Skill "${name}" is not registered in the skill catalog.`);
    this.name = "SkillNotFoundError";
  }
}

// ── Service ───────────────────────────────────────────────────────────────────

export class SkillLoader {
  private static readonly BASE_DIR = join(__dirname);

  /** Returns the full playbook text for a registered skill. */
  static load(name: SkillName): string {
    const entry = SKILL_CATALOG.find((s) => s.name === name);
    if (!entry) {
      throw new SkillNotFoundError(name);
    }

    const fullPath = join(SkillLoader.BASE_DIR, entry.playbookPath);
    return readFileSync(fullPath, "utf8");
  }

  /** Lists all registered skills with their descriptions. */
  static list(): ReadonlyArray<Pick<SkillEntry, "name" | "description">> {
    return SKILL_CATALOG.map(({ name, description }) => ({ name, description }));
  }

  /**
   * Returns skills that write to any of the given context fields.
   * Used by HERMAS to route a context-merge event to the right skill.
   */
  static findWritersOf(contextField: string): SkillName[] {
    return SKILL_CATALOG
      .filter((s) => s.writesContextFields.includes(contextField))
      .map((s) => s.name as SkillName);
  }

  /**
   * Returns skills whose read-dependencies are all satisfied by the
   * provided context fields. Used to determine what agents can run now.
   */
  static findReadySkills(availableContextFields: string[]): SkillName[] {
    return SKILL_CATALOG
      .filter((s) =>
        s.readsContextFields.every((f) => availableContextFields.includes(f))
      )
      .map((s) => s.name as SkillName);
  }
}
