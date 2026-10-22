// ─────────────────────────────────────────────────────────────────────────────
// Skill Pack Registry — Unit Tests
// Spec: Professional AI Harness  |  Requirements: 1.1, 1.2, 1.3, 1.4, 1.6
// ─────────────────────────────────────────────────────────────────────────────

import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { SkillPackRegistry } from "@/lib/registry/skill-pack-registry";
import type { PackFsAdapter } from "@/lib/registry/skill-pack-registry";
import { SUPPORTED_API_VERSION } from "@/lib/registry/types";
import type { SkillPackManifest } from "@/lib/registry/types";

// ── Mock Supabase service-role client ─────────────────────────────────────────
// We mock the server module so register() and listForWorkspace() don't need
// a real database connection in unit tests.

const mockInsert = vi.fn().mockResolvedValue({ error: null });
const mockMaybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
const mockSelect = vi.fn();
const mockEq = vi.fn();
const mockFrom = vi.fn();

// Build a chainable Supabase mock: .from() → .select() → .eq() → .maybeSingle() / .eq()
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
    from: mockFrom,
  }),
}));

// ── Helpers ───────────────────────────────────────────────────────────────────

function validManifest(overrides: Partial<SkillPackManifest> = {}): SkillPackManifest {
  return {
    id: "test-pack",
    name: "Test Pack",
    version: "1.0.0",
    apiVersion: SUPPORTED_API_VERSION,
    description: "A test skill pack",
    capabilities: ["test_capability"],
    requiredTools: ["grounded_search"],
    autonomyLevel: "L2",
    locale: ["ar", "en"],
    author: "Test Team",
    ...overrides,
  };
}

/** Write a manifest.json to a temp directory and return the file path. */
function writeManifestToTemp(manifest: SkillPackManifest): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "skill-pack-test-"));
  const filePath = path.join(dir, "manifest.json");
  fs.writeFileSync(filePath, JSON.stringify(manifest), "utf-8");
  return filePath;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("SkillPackRegistry.validateVersion", () => {
  let registry: SkillPackRegistry;

  beforeEach(() => {
    registry = new SkillPackRegistry();
  });

  test("returns valid=true for a fully correct manifest", () => {
    const result = registry.validateVersion(validManifest());
    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  test("rejects manifest with wrong apiVersion", () => {
    const result = registry.validateVersion(validManifest({ apiVersion: "1.0" }));
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([expect.stringContaining("apiVersion")])
    );
  });

  test("rejects manifest missing required fields — id", () => {
    const m = validManifest({ id: "" });
    const result = registry.validateVersion(m);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('"id"'))).toBe(true);
  });

  test("rejects manifest missing required fields — name", () => {
    const m = validManifest({ name: "" });
    expect(registry.validateVersion(m).valid).toBe(false);
  });

  test("rejects manifest missing required fields — description", () => {
    const m = validManifest({ description: "" });
    expect(registry.validateVersion(m).valid).toBe(false);
  });

  test("rejects manifest missing required fields — author", () => {
    const m = validManifest({ author: "" });
    expect(registry.validateVersion(m).valid).toBe(false);
  });

  test("rejects manifest with invalid autonomyLevel", () => {
    // @ts-expect-error — intentionally invalid for test
    const m = validManifest({ autonomyLevel: "L5" });
    const result = registry.validateVersion(m);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("autonomyLevel"))).toBe(true);
  });

  test("accepts all valid autonomy levels — L0, L1, L2, L3", () => {
    for (const level of ["L0", "L1", "L2", "L3"] as const) {
      const result = registry.validateVersion(validManifest({ autonomyLevel: level }));
      expect(result.valid).toBe(true);
    }
  });

  test("rejects non-array capabilities", () => {
    // @ts-expect-error — intentionally invalid
    const m = validManifest({ capabilities: "not-an-array" });
    const result = registry.validateVersion(m);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("capabilities"))).toBe(true);
  });

  test("rejects non-array requiredTools", () => {
    // @ts-expect-error — intentionally invalid
    const m = validManifest({ requiredTools: null });
    const result = registry.validateVersion(m);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("requiredTools"))).toBe(true);
  });

  test("rejects empty locale array", () => {
    const m = validManifest({ locale: [] });
    const result = registry.validateVersion(m);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("locale"))).toBe(true);
  });

  test("rejects locale array with invalid values", () => {
    // @ts-expect-error — intentionally invalid
    const m = validManifest({ locale: ["fr"] });
    const result = registry.validateVersion(m);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("locale"))).toBe(true);
  });

  test("accepts locale with only 'ar'", () => {
    const result = registry.validateVersion(validManifest({ locale: ["ar"] }));
    expect(result.valid).toBe(true);
  });

  test("accepts locale with only 'en'", () => {
    const result = registry.validateVersion(validManifest({ locale: ["en"] }));
    expect(result.valid).toBe(true);
  });

  test("rejects non-kebab-case id", () => {
    const m = validManifest({ id: "Test_Pack" });
    const result = registry.validateVersion(m);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("kebab-case"))).toBe(true);
  });

  test("rejects id with spaces", () => {
    const m = validManifest({ id: "test pack" });
    const result = registry.validateVersion(m);
    expect(result.valid).toBe(false);
  });

  test("accepts valid kebab-case ids", () => {
    for (const id of ["validation-copilot", "business-health", "a1-pack", "pack"]) {
      const result = registry.validateVersion(validManifest({ id }));
      expect(result.valid).toBe(true);
    }
  });

  test("accumulates multiple errors — does not short-circuit", () => {
    const m: SkillPackManifest = {
      id: "",
      name: "",
      version: "1.0.0",
      apiVersion: "1.0",     // wrong version
      description: "",
      // @ts-expect-error — intentionally invalid: capabilities must be an array
      capabilities: "bad",
      requiredTools: [],
      autonomyLevel: "L0",
      locale: ["en"],
      author: "",
    };
    const result = registry.validateVersion(m);
    expect(result.valid).toBe(false);
    // Should accumulate at least 4 errors: id, name, description, apiVersion, capabilities, author
    expect(result.errors.length).toBeGreaterThanOrEqual(4);
  });
});

describe("SkillPackRegistry.register", () => {
  let registry: SkillPackRegistry;
  let tempFiles: string[] = [];

  beforeEach(() => {
    registry = new SkillPackRegistry();
    tempFiles = [];
    vi.clearAllMocks();
  });

  afterEach(() => {
    for (const f of tempFiles) {
      try { fs.unlinkSync(f); } catch { /* ignore */ }
      try { fs.rmdirSync(path.dirname(f)); } catch { /* ignore */ }
    }
  });

  test("returns success=true and packId on valid manifest with no duplicate", async () => {
    const manifestPath = writeManifestToTemp(validManifest());
    tempFiles.push(manifestPath);

    // Mock: no existing pack (null data), successful insert
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      insert: vi.fn().mockResolvedValue({ error: null }),
    };
    mockFrom.mockReturnValue(chain);

    const result = await registry.register(manifestPath);
    expect(result.success).toBe(true);
    expect(result.packId).toBe("test-pack");
    expect(result.error).toBeUndefined();
  });

  test("returns INVALID_MANIFEST when file does not exist", async () => {
    const result = await registry.register("/nonexistent/path/manifest.json");
    expect(result.success).toBe(false);
    expect(result.error?.code).toBe("INVALID_MANIFEST");
  });

  test("returns INVALID_MANIFEST when file contains invalid JSON", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sp-test-"));
    const filePath = path.join(dir, "manifest.json");
    fs.writeFileSync(filePath, "{ not valid json", "utf-8");
    tempFiles.push(filePath);

    const result = await registry.register(filePath);
    expect(result.success).toBe(false);
    expect(result.error?.code).toBe("INVALID_MANIFEST");
  });

  test("returns VERSION_MISMATCH for wrong apiVersion", async () => {
    const manifestPath = writeManifestToTemp(validManifest({ apiVersion: "1.0" }));
    tempFiles.push(manifestPath);

    const result = await registry.register(manifestPath);
    expect(result.success).toBe(false);
    expect(result.error?.code).toBe("VERSION_MISMATCH");
  });

  test("returns MISSING_REQUIRED_FIELD when required field is empty", async () => {
    const manifestPath = writeManifestToTemp(validManifest({ name: "" }));
    tempFiles.push(manifestPath);

    const result = await registry.register(manifestPath);
    expect(result.success).toBe(false);
    expect(result.error?.code).toBe("MISSING_REQUIRED_FIELD");
  });

  test("returns DUPLICATE_ID when pack with same ID already exists", async () => {
    const manifestPath = writeManifestToTemp(validManifest());
    tempFiles.push(manifestPath);

    // Mock: existing pack found
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: { id: "test-pack" }, error: null }),
    };
    mockFrom.mockReturnValue(chain);

    const result = await registry.register(manifestPath);
    expect(result.success).toBe(false);
    expect(result.error?.code).toBe("DUPLICATE_ID");
    expect(result.error?.message).toContain("test-pack");
  });

  test("returns INVALID_MANIFEST on Supabase lookup error", async () => {
    const manifestPath = writeManifestToTemp(validManifest());
    tempFiles.push(manifestPath);

    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: { message: "DB connection failed" } }),
    };
    mockFrom.mockReturnValue(chain);

    const result = await registry.register(manifestPath);
    expect(result.success).toBe(false);
    expect(result.error?.code).toBe("INVALID_MANIFEST");
    expect(result.error?.details).toContain("DB connection failed");
  });

  test("returns INVALID_MANIFEST on Supabase insert error", async () => {
    const manifestPath = writeManifestToTemp(validManifest());
    tempFiles.push(manifestPath);

    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      insert: vi.fn().mockResolvedValue({ error: { message: "insert failed" } }),
    };
    mockFrom.mockReturnValue(chain);

    const result = await registry.register(manifestPath);
    expect(result.success).toBe(false);
    expect(result.error?.code).toBe("INVALID_MANIFEST");
  });
});

describe("SkillPackRegistry.loadPlaybook", () => {
  let registry: SkillPackRegistry;
  let tempDir: string;

  beforeEach(() => {
    registry = new SkillPackRegistry();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "playbook-test-"));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test("loads the correct playbook for the requested pack only", async () => {
    // Create a pack structure in tempDir
    const packId = "my-pack";
    const playbookDir = path.join(tempDir, packId, "playbooks");
    fs.mkdirSync(playbookDir, { recursive: true });
    const content = "# My Pack Playbook\n\nThis is the main playbook.";
    fs.writeFileSync(path.join(playbookDir, "main.md"), content, "utf-8");

    // Point the registry at the temp directory that acts as the packs root.
    const tempRegistry = new SkillPackRegistry({ packsDir: tempDir });

    const loaded = await tempRegistry.loadPlaybook("my-pack");
    expect(loaded).toBe(content);
  });

  test("throws when playbook file does not exist", async () => {
    await expect(registry.loadPlaybook("nonexistent-pack")).rejects.toThrow(
      /Playbook not found for pack "nonexistent-pack"/
    );
  });

  test("throws on invalid (non-kebab-case) packId", async () => {
    await expect(registry.loadPlaybook("../etc/passwd")).rejects.toThrow(
      /Invalid Pack ID/
    );
  });

  test("throws on packId with uppercase letters", async () => {
    await expect(registry.loadPlaybook("MyPack")).rejects.toThrow(/Invalid Pack ID/);
  });

  test("throws on empty packId", async () => {
    await expect(registry.loadPlaybook("")).rejects.toThrow(/Invalid Pack ID/);
  });

  test("does NOT load another pack's playbook when a valid packId is provided", async () => {
    // This test verifies isolation: requesting "pack-a" should never touch "pack-b"
    const readPaths: string[] = [];
    const isolatingFs: PackFsAdapter = {
      existsSync: () => true,
      readdirSync: () => [],
      watch: () => ({ on: () => undefined, close: () => undefined }),
      readFileSync: (target) => {
        readPaths.push(target);
        if (target.includes("pack-b")) {
          throw new Error("Should not read pack-b playbook when requesting pack-a");
        }
        throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      },
    };

    const isolatingRegistry = new SkillPackRegistry({
      packsDir: tempDir,
      fs: isolatingFs,
    });

    await expect(isolatingRegistry.loadPlaybook("pack-a")).rejects.toThrow();
    // Verify pack-b's path was never read
    expect(readPaths).not.toContain(expect.stringContaining("pack-b"));
    expect(readPaths).toHaveLength(1);
  });
});

describe("SkillPackRegistry.listForWorkspace", () => {
  let registry: SkillPackRegistry;

  beforeEach(() => {
    registry = new SkillPackRegistry();
    vi.clearAllMocks();
  });

  test("returns mapped PackSummary array for enabled packs", async () => {
    const mockData = [
      {
        enabled: true,
        skill_packs: {
          id: "validation-copilot",
          name: "Validation Copilot",
          version: "1.0.0",
          status: "active",
          capabilities: ["startup_validation"],
          default_autonomy_level: "L2",
        },
      },
    ];

    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      data: mockData,
      error: null,
      then: vi.fn(),
    };
    // Make the chain resolve when awaited
    const resolvedChain = {
      ...chain,
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockResolvedValue({ data: mockData, error: null }),
    };
    // Override final .eq() to resolve
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ data: mockData, error: null }),
          }),
        }),
      }),
    });

    const result = await registry.listForWorkspace("workspace-123");
    expect(result).toHaveLength(1);
    expect(result[0]?.id).toBe("validation-copilot");
    expect(result[0]?.enabled).toBe(true);
    expect(result[0]?.autonomyLevel).toBe("L2");
    expect(result[0]?.capabilities).toEqual(["startup_validation"]);
  });

  test("returns empty array when no packs are enabled", async () => {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ data: [], error: null }),
          }),
        }),
      }),
    });

    const result = await registry.listForWorkspace("workspace-no-packs");
    expect(result).toEqual([]);
  });

  test("returns empty array when data is null", async () => {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ data: null, error: null }),
          }),
        }),
      }),
    });

    const result = await registry.listForWorkspace("workspace-null");
    expect(result).toEqual([]);
  });

  test("throws when Supabase returns an error", async () => {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ data: null, error: { message: "query failed" } }),
          }),
        }),
      }),
    });

    await expect(registry.listForWorkspace("workspace-error")).rejects.toThrow(
      /Failed to list packs/
    );
  });

  test("throws on empty workspaceId", async () => {
    await expect(registry.listForWorkspace("")).rejects.toThrow("workspaceId");
  });
});

describe("SkillPackRegistry.startHotDiscovery", () => {
  let registry: SkillPackRegistry;

  beforeEach(() => {
    registry = new SkillPackRegistry();
    vi.clearAllMocks();
    // Ensure _pollInterval and _watcher are null before each test
  });

  afterEach(() => {
    registry.stopDiscovery();
    vi.restoreAllMocks();
  });

  test("stopDiscovery clears interval and watcher without throwing", () => {
    // Should not throw even if discovery was never started
    expect(() => registry.stopDiscovery()).not.toThrow();
  });

  test("startHotDiscovery is idempotent — calling twice does not create duplicate intervals", () => {
    const setIntervalSpy = vi.spyOn(globalThis, "setInterval").mockReturnValue(1 as unknown as ReturnType<typeof setInterval>);

    // Inject a filesystem where the packs dir does not exist → no fs.watch.
    const missingDirFs: PackFsAdapter = {
      existsSync: () => false,
      readFileSync: () => "",
      readdirSync: () => [],
      watch: () => ({ on: () => undefined, close: () => undefined }),
    };
    const isolatedRegistry = new SkillPackRegistry({
      packsDir: path.join(os.tmpdir(), "skill-pack-missing-dir"),
      fs: missingDirFs,
    });

    // Mock Supabase for the immediate scan
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockResolvedValue({ data: [], error: null }),
    });

    isolatedRegistry.startHotDiscovery();
    isolatedRegistry.startHotDiscovery(); // second call — should be no-op

    // setInterval should only be called once
    expect(setIntervalSpy).toHaveBeenCalledTimes(1);

    isolatedRegistry.stopDiscovery();
  });
});

describe("SUPPORTED_API_VERSION constant", () => {
  test("equals '2.3'", () => {
    expect(SUPPORTED_API_VERSION).toBe("2.3");
  });
});
