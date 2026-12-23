import { describe, expect, it } from "vitest";
import { routeToSkill } from "../../../../../packages/skills/skill-orchestrator-integration";
import { getOptimizedSkillContext } from "../skills/skill-router-integration";

describe("skill routing boundaries", () => {
  it("does not match the market trigger inside marketplace", () => {
    const routing = routeToSkill({
      userIntent: "I am building a marketplace checkout",
      companyContext: { domain: "ecommerce marketplace" },
    });

    expect(routing.primarySkill.name).not.toBe("market-research");
  });

  it("respects the remaining token estimate when loading supporting playbooks", () => {
    const routing = routeToSkill({
      userIntent: "validate my startup idea and research the market",
      tokenBudget: 10_000,
    });
    const tokenBudget = routing.primarySkill.estimatedTokens;
    const context = getOptimizedSkillContext(routing, tokenBudget);

    expect(context.supporting).toEqual([]);
    expect(context.total).toBe(routing.primarySkill.estimatedTokens);
  });

  it("fails clearly when the primary playbook cannot fit the token budget", () => {
    const routing = routeToSkill({ userIntent: "validate my startup idea" });
    expect(() =>
      getOptimizedSkillContext(routing, routing.primarySkill.estimatedTokens - 1)
    ).toThrow(RangeError);
  });
});
