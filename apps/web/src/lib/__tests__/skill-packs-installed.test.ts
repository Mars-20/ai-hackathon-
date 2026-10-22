// ─────────────────────────────────────────────────────────────────────────────
// Skill Pack installation checkpoint — Phase 2, Task 2.8
// Spec: Professional AI Harness  |  Requirements: 1.1, 1.2, 1.3, 1.8
//
// Verifies the four installed Skill Packs on disk:
//   • satisfy the Skill Pack Contract (manifest.json, playbooks/main.md,
//     evidence-model.json, acceptance-criteria.json)
//   • carry manifests the Registry accepts (validateVersion passes)
//   • each loadPlaybook() returns ONLY that pack's playbook
//   • hot-discovery registers a newly added pack within the 30s window
// ─────────────────────────────────────────────────────────────────────────────

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as nodeFs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  SkillPackRegistry,
  nodeFsAdapter,
  resolveSkillPacksDir,
  type PackFsAdapter,
} from "@/lib/registry/skill-pack-registry";
import { SUPPORTED_API_VERSION, type SkillPackManifest } from "@/lib/registry/types";

// ── Supabase mock ────────────────────────────────────────────────────────────

interface RegisteredRow {
  id: string;
}

const dbState = {
  registered: [] as RegisteredRow[],
  inserted: [] as Array<Record<string, unknown>>,
};

function createChain() {
  const chain: Record<string, unknown> = {};
  const state = { eq: null as [string, unknown] | null };

  chain.select = () => chain;
  chain.eq = (column: string, value: unknown) => {
    state.eq = [column, value];
    return chain;
  };
  chain.maybeSingle = () => {
    const wanted = state.eq?.[1];
    const found = dbState.registered.find((row) => row.id === wanted);
    return Promise.resolve({ data: found ?? null, error: null });
  };
  chain.insert = (row: Record<string, unknown>) => {
    dbState.inserted.push(row);
    dbState.registered.push({ id: String(row.id) });
    return Promise.resolve({ error: null });
  };
  chain.then = (
    onFulfilled: (value: unknown) => unknown,
    onRejected: (reason: unknown) => unknown
  ) =>
    Promise.resolve({
      data: dbState.registered.map((row) => ({ id: row.id })),
      error: null,
    }).then(onFulfilled, onRejected);

  return chain;
}

vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: () => ({ from: () => createChain() }),
}));

// ── Helpers ──────────────────────────────────────────────────────────────────

/** The real `packages/skill-packs` directory of this repository. */
const REAL_PACKS_DIR = resolveSkillPacksDir(nodeFsAdapter, process.cwd());

/** The four packs Requirement 1.8 requires to be installed by default. */
const REQUIRED_PACK_IDS = [
  "validation-copilot",
  "business-health",
  "brand-identity",
  "customer-communication",
] as const;

/** A unique marker per pack, taken from its playbook title. */
const PACK_MARKERS: Record<string, string> = {
  "validation-copilot": "# Validation Copilot — Main Playbook",
  "business-health": "# Business Health — Main Playbook",
  "brand-identity": "# Brand & Identity — Main Playbook",
  "customer-communication": "# Customer Communication — Main Playbook",
};

/** Files the Skill Pack Contract marks as mandatory. */
const CONTRACT_FILES = [
  "manifest.json",
  path.join("playbooks", "main.md"),
  "evidence-model.json",
  "acceptance-criteria.json",
];

/** fs adapter that never watches — forces the 30s interval path to be the trigger. */
const noWatchAdapter: PackFsAdapter = {
  ...nodeFsAdapter,
  watch: () => ({
    on: () => undefined,
    close: () => undefined,
  }),
};

function readManifest(packId: string): SkillPackManifest {
  const raw = nodeFs.readFileSync(
    path.join(REAL_PACKS_DIR, packId, "manifest.json"),
    "utf-8"
  );
  return JSON.parse(raw) as SkillPackManifest;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("Feature: professional-ai-harness — installed Skill Packs (Task 2.8)", () => {
  beforeEach(() => {
    dbState.registered = [];
    dbState.inserted = [];
  });

  describe("Requirement 1.8 — four packs installed by default", () => {
    it("exposes all four required pack directories on disk", () => {
      for (const packId of REQUIRED_PACK_IDS) {
        expect(nodeFs.existsSync(path.join(REAL_PACKS_DIR, packId))).toBe(true);
      }
    });

    it("gives every pack the full Skill Pack Contract", () => {
      for (const packId of REQUIRED_PACK_IDS) {
        for (const file of CONTRACT_FILES) {
          const target = path.join(REAL_PACKS_DIR, packId, file);
          expect(
            nodeFs.existsSync(target),
            `${packId} is missing mandatory contract file: ${file}`
          ).toBe(true);
        }
      }
    });

    it("ships parseable JSON for the manifest, evidence model and acceptance criteria", () => {
      for (const packId of REQUIRED_PACK_IDS) {
        for (const file of ["manifest.json", "evidence-model.json", "acceptance-criteria.json"]) {
          const raw = nodeFs.readFileSync(
            path.join(REAL_PACKS_DIR, packId, file),
            "utf-8"
          );
          expect(() => JSON.parse(raw), `${packId}/${file} is not valid JSON`).not.toThrow();
        }
      }
    });

    it("keeps the manifest id equal to the directory name", () => {
      for (const packId of REQUIRED_PACK_IDS) {
        expect(readManifest(packId).id).toBe(packId);
      }
    });
  });

  describe("Requirement 1.1 / 1.4 — manifests are accepted by the Registry", () => {
    const registry = new SkillPackRegistry({ packsDir: REAL_PACKS_DIR });

    it("validates every installed manifest", () => {
      for (const packId of REQUIRED_PACK_IDS) {
        const result = registry.validateVersion(readManifest(packId));
        expect(result.errors, `${packId} failed validation`).toEqual([]);
        expect(result.valid).toBe(true);
      }
    });

    it("pins every installed manifest to the supported runtime API version", () => {
      for (const packId of REQUIRED_PACK_IDS) {
        expect(readManifest(packId).apiVersion).toBe(SUPPORTED_API_VERSION);
      }
    });

    it("gives every installed pack a valid autonomy level, locale and tool list", () => {
      for (const packId of REQUIRED_PACK_IDS) {
        const manifest = readManifest(packId);
        expect(["L0", "L1", "L2", "L3"]).toContain(manifest.autonomyLevel);
        expect(manifest.locale.length).toBeGreaterThan(0);
        for (const locale of manifest.locale) {
          expect(["ar", "en"]).toContain(locale);
        }
        expect(Array.isArray(manifest.capabilities)).toBe(true);
        expect(manifest.capabilities.length).toBeGreaterThan(0);
        expect(Array.isArray(manifest.requiredTools)).toBe(true);
        for (const tool of manifest.requiredTools) {
          expect([
            "grounded_search",
            "fetch_page",
            "stats",
            "campaign",
            "save_artifact",
            "prospect_search",
          ]).toContain(tool);
        }
      }
    });
  });

  describe("Requirement 1.3 — each pack loads only its own playbook", () => {
    const registry = new SkillPackRegistry({ packsDir: REAL_PACKS_DIR });

    it("returns the requested pack's playbook and no other pack's playbook", async () => {
      for (const packId of REQUIRED_PACK_IDS) {
        const playbook = await registry.loadPlaybook(packId);
        expect(playbook).toContain(PACK_MARKERS[packId]);
        for (const otherId of REQUIRED_PACK_IDS) {
          if (otherId === packId) continue;
          expect(
            playbook,
            `${packId}'s playbook leaked ${otherId}'s playbook`
          ).not.toContain(PACK_MARKERS[otherId]);
        }
      }
    });

    it("rejects an unknown pack id instead of resolving to a sibling", async () => {
      await expect(registry.loadPlaybook("not-a-real-pack")).rejects.toThrow(
        /Playbook not found for pack/
      );
    });
  });

  describe("Requirement 1.2 — hot discovery registers a new pack within 30 seconds", () => {
    let tempDir: string;
    let registry: SkillPackRegistry;

    beforeEach(() => {
      vi.useFakeTimers();
      tempDir = nodeFs.mkdtempSync(path.join(os.tmpdir(), "skill-packs-"));
      registry = new SkillPackRegistry({ packsDir: tempDir, fs: noWatchAdapter });
    });

    afterEach(() => {
      registry.stopDiscovery();
      vi.useRealTimers();
      nodeFs.rmSync(tempDir, { recursive: true, force: true });
    });

    function writePack(packId: string, version = "1.0.0"): void {
      const dir = path.join(tempDir, packId);
      nodeFs.mkdirSync(path.join(dir, "playbooks"), { recursive: true });
      nodeFs.writeFileSync(
        path.join(dir, "manifest.json"),
        JSON.stringify({
          id: packId,
          name: packId,
          version,
          apiVersion: SUPPORTED_API_VERSION,
          description: `checkpoint pack ${packId}`,
          capabilities: ["checkpoint"],
          requiredTools: ["stats"],
          autonomyLevel: "L1",
          locale: ["en"],
          author: "checkpoint",
        }),
        "utf-8"
      );
      nodeFs.writeFileSync(
        path.join(dir, "playbooks", "main.md"),
        `# ${packId} — Main Playbook\n`,
        "utf-8"
      );
    }

    it("registers a pack added after start-up within the 30s discovery window", async () => {
      writePack("checkpoint-pack-a");
      registry.startHotDiscovery();

      // The immediate first scan registers the pack that already exists.
      await vi.advanceTimersByTimeAsync(0);
      expect(dbState.registered.map((r) => r.id)).toContain("checkpoint-pack-a");

      // A pack dropped in later is picked up by the 30s fallback interval.
      writePack("checkpoint-pack-b");
      expect(dbState.registered.map((r) => r.id)).not.toContain("checkpoint-pack-b");

      await vi.advanceTimersByTimeAsync(30_000);
      expect(dbState.registered.map((r) => r.id)).toContain("checkpoint-pack-b");
    });

    it("does not re-register a pack that is already in the registry", async () => {
      writePack("checkpoint-pack-c");
      registry.startHotDiscovery();
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(30_000);

      const insertsForC = dbState.inserted.filter(
        (row) => row.id === "checkpoint-pack-c"
      );
      expect(insertsForC).toHaveLength(1);
    });
  });
});
