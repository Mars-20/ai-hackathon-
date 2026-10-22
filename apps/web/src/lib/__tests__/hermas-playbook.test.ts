// Task 3.9 — pack playbook resolution + per-request scope
// Spec: Professional AI Harness  |  Requirements: 1.3, 2.1
//
// The agent route must be able to run ONE Skill Pack's playbook per request,
// identified only by that pack's id. These tests lock the three properties the
// design depends on:
//   1. a caller-supplied reference can only ever name a real pack id
//      (no traversal, no arbitrary file read),
//   2. the resolved playbook is the pack's own `playbooks/main.md`,
//   3. the binding is per asynchronous context, so concurrent requests can
//      never observe each other's playbook.

import { describe, expect, it } from "vitest";

import {
  composePackSystemInstruction,
  extractPackIdFromPlaybookPath,
  getActivePackPlaybookScope,
  resolvePackPlaybookScope,
  runWithPackPlaybookScope,
  type PackPlaybookScope,
} from "@/lib/hermas/playbook";

const REAL_PACK_ID = "validation-copilot";

describe("extractPackIdFromPlaybookPath", () => {
  it("accepts a bare kebab-case pack id", () => {
    expect(extractPackIdFromPlaybookPath(REAL_PACK_ID)).toBe(REAL_PACK_ID);
    expect(extractPackIdFromPlaybookPath("business-health")).toBe("business-health");
  });

  it("accepts a relative path in the skill-packs layout", () => {
    expect(
      extractPackIdFromPlaybookPath(
        "packages/skill-packs/validation-copilot/playbooks/main.md"
      )
    ).toBe(REAL_PACK_ID);
  });

  it("accepts an absolute Windows path in the skill-packs layout", () => {
    expect(
      extractPackIdFromPlaybookPath(
        "D:\\Downloads\\Ai_OS\\packages\\skill-packs\\validation-copilot\\playbooks\\main.md"
      )
    ).toBe(REAL_PACK_ID);
  });

  it("rejects a path traversal attempt", () => {
    expect(extractPackIdFromPlaybookPath("../../../../etc/passwd")).toBeNull();
    expect(
      extractPackIdFromPlaybookPath("packages/skill-packs/../secrets/playbooks/main.md")
    ).toBeNull();
  });

  it("rejects a skill-packs path that points at a different file", () => {
    expect(
      extractPackIdFromPlaybookPath(
        "packages/skill-packs/validation-copilot/manifest.json"
      )
    ).toBeNull();
  });

  it("rejects an id that is not kebab-case", () => {
    expect(extractPackIdFromPlaybookPath("validation_copilot")).toBeNull();
    expect(extractPackIdFromPlaybookPath("Validation-Copilot")).toBeNull();
    expect(extractPackIdFromPlaybookPath("-validation")).toBeNull();
  });

  it("rejects an empty reference", () => {
    expect(extractPackIdFromPlaybookPath("")).toBeNull();
    expect(extractPackIdFromPlaybookPath("   ")).toBeNull();
  });
});

describe("resolvePackPlaybookScope", () => {
  it("resolves the installed pack's own playbook", async () => {
    const scope = await resolvePackPlaybookScope(REAL_PACK_ID);

    expect(scope).not.toBeNull();
    expect(scope?.packId).toBe(REAL_PACK_ID);
    expect(scope?.playbook).toContain("Validation Copilot");
    expect(scope?.playbook.length).toBeGreaterThan(200);
  });

  it("resolves a pack from a full path in the skill-packs layout", async () => {
    const scope = await resolvePackPlaybookScope(
      "packages/skill-packs/validation-copilot/playbooks/main.md"
    );

    expect(scope?.packId).toBe(REAL_PACK_ID);
  });

  it("returns null for an unknown pack", async () => {
    expect(await resolvePackPlaybookScope("no-such-pack-xyz")).toBeNull();
  });

  it("returns null for a traversal attempt", async () => {
    expect(await resolvePackPlaybookScope("../../../../etc/passwd")).toBeNull();
    expect(
      await resolvePackPlaybookScope("packages/skill-packs/../secrets/playbooks/main.md")
    ).toBeNull();
  });

  it("returns null for a non-string reference", async () => {
    expect(await resolvePackPlaybookScope(undefined)).toBeNull();
    expect(await resolvePackPlaybookScope(null)).toBeNull();
    expect(await resolvePackPlaybookScope(42)).toBeNull();
    expect(await resolvePackPlaybookScope({ packId: REAL_PACK_ID })).toBeNull();
  });
});

describe("composePackSystemInstruction", () => {
  const scope: PackPlaybookScope = {
    packId: "pack-a",
    playbook: "PLAYBOOK-A",
  };

  it("puts the pack playbook first and the platform contract last", () => {
    const composed = composePackSystemInstruction("PLATFORM-CONTRACT", scope);

    expect(composed).toBeDefined();
    expect(composed?.indexOf("PLAYBOOK-A")).toBe(0);
    expect(composed).toContain("PLATFORM-CONTRACT");
    expect(composed!.indexOf("PLATFORM-CONTRACT")).toBeGreaterThan(
      composed!.indexOf("PLAYBOOK-A")
    );
  });

  it("leaves the platform instruction untouched when no pack scope is bound", () => {
    expect(composePackSystemInstruction("PLATFORM-CONTRACT", undefined)).toBe(
      "PLATFORM-CONTRACT"
    );
    expect(composePackSystemInstruction("  ", undefined)).toBeUndefined();
    expect(composePackSystemInstruction(undefined, undefined)).toBeUndefined();
  });

  it("uses the playbook alone when there is no platform instruction", () => {
    expect(composePackSystemInstruction(undefined, scope)).toBe("PLAYBOOK-A");
    expect(composePackSystemInstruction("   ", scope)).toBe("PLAYBOOK-A");
  });
});

describe("pack playbook scope binding", () => {
  it("has no scope outside a run", () => {
    expect(getActivePackPlaybookScope()).toBeUndefined();
  });

  it("binds the scope inside a run", () => {
    const scope: PackPlaybookScope = { packId: "pack-a", playbook: "PLAYBOOK-A" };

    runWithPackPlaybookScope(scope, () => {
      expect(getActivePackPlaybookScope()?.packId).toBe("pack-a");
    });
  });

  it("binds nothing when the scope is null", () => {
    expect(getActivePackPlaybookScope()).toBeUndefined();

    runWithPackPlaybookScope(null, () => {
      expect(getActivePackPlaybookScope()).toBeUndefined();
    });
  });

  it("restores the outer scope after a nested null run", () => {
    const outer: PackPlaybookScope = { packId: "outer", playbook: "P" };

    runWithPackPlaybookScope(outer, () => {
      expect(getActivePackPlaybookScope()?.packId).toBe("outer");

      runWithPackPlaybookScope(null, () => {
        expect(getActivePackPlaybookScope()).toBeUndefined();
      });

      expect(getActivePackPlaybookScope()?.packId).toBe("outer");
    });
  });

  it("keeps concurrent flows isolated from each other", async () => {
    const scopeA: PackPlaybookScope = { packId: "pack-a", playbook: "PLAYBOOK-A" };
    const scopeB: PackPlaybookScope = { packId: "pack-b", playbook: "PLAYBOOK-B" };
    const observed: string[] = [];

    const flowA = runWithPackPlaybookScope(scopeA, async () => {
      observed.push(`a-start:${getActivePackPlaybookScope()?.packId}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
      observed.push(`a-end:${getActivePackPlaybookScope()?.packId}`);
    });

    const flowB = runWithPackPlaybookScope(scopeB, async () => {
      observed.push(`b-start:${getActivePackPlaybookScope()?.packId}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      observed.push(`b-end:${getActivePackPlaybookScope()?.packId}`);
    });

    await Promise.all([flowA, flowB]);

    expect(observed).toContain("a-start:pack-a");
    expect(observed).toContain("a-end:pack-a");
    expect(observed).toContain("b-start:pack-b");
    expect(observed).toContain("b-end:pack-b");
    expect(observed.filter((o) => o.endsWith("pack-a"))).toHaveLength(2);
    expect(observed.filter((o) => o.endsWith("pack-b"))).toHaveLength(2);
  });
});
