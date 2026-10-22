// ─────────────────────────────────────────────────────────────────────────────
// Skill Pack Registry — Property-Based Tests
// Spec: Professional AI Harness  |  Requirements: 1.1, 1.3, 1.4
//
// Property 1: Playbook context isolation — only the requested pack's playbook
//             is loaded.
// Property 2: Manifest acceptance/rejection based on apiVersion compatibility.
// ─────────────────────────────────────────────────────────────────────────────

import * as fc from "fast-check";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { SkillPackRegistry } from "@/lib/registry/skill-pack-registry";
import { SUPPORTED_API_VERSION, type SkillPackManifest } from "@/lib/registry/types";

// ── Mock Supabase service-role client ─────────────────────────────────────────
// register() must not need a real database connection.

const mockInsert = vi.fn().mockResolvedValue({ error: null });
const mockMaybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });

const buildChain = () => {
  const chain: Record<string, unknown> = {};
  chain.select = vi.fn().mockReturnValue(chain);
  chain.eq = vi.fn().mockReturnValue(chain);
  chain.insert = mockInsert;
  chain.maybeSingle = mockMaybeSingle;
  return chain;
};

vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: () => ({
    from: () => buildChain(),
  }),
}));

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Kebab-case Pack IDs, matching the registry's ID contract. */
const kebabIdArb = fc
  .stringMatching(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/)
  .filter((s) => s.length <= 30);

/** Unique marker embedded in a pack's playbook so leakage is detectable. */
function markerFor(packId: string): string {
  return `SECRET-MARKER-FOR-${packId}`;
}

function validManifest(overrides: Partial<SkillPackManifest> = {}): SkillPackManifest {
  return {
    id: "prop-pack",
    name: "Property Pack",
    version: "1.0.0",
    apiVersion: SUPPORTED_API_VERSION,
    description: "A pack used by property tests",
    capabilities: ["prop_capability"],
    requiredTools: ["grounded_search"],
    autonomyLevel: "L2",
    locale: ["ar", "en"],
    author: "Property Tests",
    ...overrides,
  };
}

// ── Property 1: Playbook context isolation ───────────────────────────────────

describe("Property 1: Playbook context isolation", () => {
  let tempRoot: string;
  let registry: SkillPackRegistry;
  /** Pack IDs materialised on disk for this run. */
  let packIds: string[] = [];

  beforeAll(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "skill-pack-prop1-"));
    registry = new SkillPackRegistry({ packsDir: tempRoot });

    // Materialise a pool of distinct packs, each with a unique marker.
    const pool = fc.sample(kebabIdArb, { numRuns: 6, seed: 20261020 });
    packIds = [...new Set(pool)];
    // Guarantee at least one pack even if sampling degenerated.
    if (packIds.length === 0) packIds = ["alpha-pack"];

    for (const packId of packIds) {
      const playbookDir = path.join(tempRoot, packId, "playbooks");
      fs.mkdirSync(playbookDir, { recursive: true });
      const content = `# Playbook for ${packId}\n\n${markerFor(packId)}\n\nShared prose.\n`;
      fs.writeFileSync(path.join(playbookDir, "main.md"), content, "utf-8");
    }
  });

  afterAll(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  test("loads only the requested pack's playbook — no other pack's content leaks", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...packIds),
        async (packId) => {
          const loaded = await registry.loadPlaybook(packId);

          // The requested pack's own content is present.
          expect(loaded).toContain(markerFor(packId));

          // No other pack's marker is present. (The marker embeds the Pack ID,
          // so a bare-ID substring check would be ambiguous — "d" occurs inside
          // ordinary prose.)
          for (const otherId of packIds) {
            if (otherId === packId) continue;
            expect(loaded).not.toContain(markerFor(otherId));
          }
        }
      ),
      { numRuns: 200 }
    );
  });

  test("an unknown pack id never resolves to another pack's playbook", async () => {
    await fc.assert(
      fc.asyncProperty(
        kebabIdArb,
        async (packId) => {
          if (packIds.includes(packId)) return; // exists on disk — covered above

          await expect(registry.loadPlaybook(packId)).rejects.toThrow(
            /Playbook not found for pack/
          );
        }
      ),
      { numRuns: 200 }
    );
  });
});

// ── Property 2: Manifest acceptance/rejection by apiVersion ───────────────────

describe("Property 2: Manifest acceptance/rejection based on apiVersion", () => {
  let tempDir: string;
  let registry: SkillPackRegistry;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "skill-pack-prop2-"));
    registry = new SkillPackRegistry({ packsDir: tempDir });
  });

  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test("validateVersion accepts compatible apiVersion and rejects incompatible ones", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          fc.constantFrom("2.3", "2.2", "2.4", "1.0", "3.0", "0.1", "latest"),
          fc.string({ minLength: 1, maxLength: 12 })
        ),
        async (apiVersion) => {
          const manifest = validManifest({ apiVersion });
          const result = registry.validateVersion(manifest);
          const compatible = apiVersion === SUPPORTED_API_VERSION;

          expect(result.valid).toBe(compatible);

          if (!compatible) {
            expect(result.errors.some((e) => e.includes("apiVersion"))).toBe(true);
          }
        }
      ),
      { numRuns: 200 }
    );
  });

  test("register() reports VERSION_MISMATCH for an incompatible apiVersion and succeeds otherwise", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          fc.constantFrom("2.3", "2.2", "2.4", "1.0", "3.0", "0.1", "latest"),
          fc.string({ minLength: 1, maxLength: 12 })
        ),
        async (apiVersion) => {
          const manifest = validManifest({ apiVersion, id: "prop-register-pack" });
          const manifestPath = path.join(tempDir, "manifest.json");
          fs.writeFileSync(manifestPath, JSON.stringify(manifest), "utf-8");

          const result = await registry.register(manifestPath);
          const compatible = apiVersion === SUPPORTED_API_VERSION;

          expect(result.success).toBe(compatible);

          if (compatible) {
            expect(result.packId).toBe("prop-register-pack");
          } else {
            expect(result.error?.code).toBe("VERSION_MISMATCH");
            expect(result.error?.message).toContain("apiVersion");
          }
        }
      ),
      { numRuns: 200 }
    );
  });
});
