// ─────────────────────────────────────────────────────────────────────────────
// Skill Pack Registry
// Spec: Professional AI Harness  |  Requirements: 1.1, 1.2, 1.3, 1.4, 1.6
//
// Responsibilities:
//   • register(manifestPath)   — validate + upsert into skill_packs table
//   • startHotDiscovery()      — fs.watch + 30s interval fallback (Node.js)
//                                or 30s Supabase poll (Vercel serverless)
//   • loadPlaybook(packId)     — load playbooks/main.md for the requested pack ONLY
//   • listForWorkspace(workspaceId) — join skill_packs ∩ workspace_pack_settings
//   • validateVersion(manifest)    — version + required-field contract checks
// ─────────────────────────────────────────────────────────────────────────────

import * as nodeFs from "node:fs";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { createServiceRoleClient } from "@/lib/supabase/server";
import {
  SUPPORTED_API_VERSION,
  type PackSummary,
  type RegisterResult,
  type SkillPackManifest,
  type ValidationResult,
} from "@/lib/registry/types";

// ── Filesystem abstraction ────────────────────────────────────────────────────
// The adapter and the packs-dir resolver live in ./packs-dir so that a
// server-only-free consumer (the agent route loading a pack playbook) can
// reuse them without dragging in this module's Supabase dependency.

import {
  nodeFsAdapter,
  resolveSkillPacksDir,
  type PackFsAdapter,
  type PackWatcher,
} from "./packs-dir";

export { nodeFsAdapter, resolveSkillPacksDir };
export type { PackFsAdapter, PackWatcher };

// ── Constants ─────────────────────────────────────────────────────────────────

/** Hot-discovery poll interval in milliseconds. */
const DISCOVERY_INTERVAL_MS = 30_000;

/** Required top-level fields that must be present and non-empty in a manifest. */
const REQUIRED_MANIFEST_FIELDS: ReadonlyArray<keyof SkillPackManifest> = [
  "id",
  "name",
  "version",
  "apiVersion",
  "description",
  "capabilities",
  "requiredTools",
  "autonomyLevel",
  "locale",
  "author",
];

/** Valid autonomy levels as per the Pack Contract. */
const VALID_AUTONOMY_LEVELS = new Set<string>(["L0", "L1", "L2", "L3"]);

// ── Environment detection ─────────────────────────────────────────────────────

/**
 * Returns true when running inside a Vercel serverless function.
 * In that environment, the filesystem is read-only (no fs.watch support)
 * so we fall back to Supabase polling.
 */
function isVercelServerless(): boolean {
  return process.env.VERCEL === "1" || process.env.VERCEL_ENV !== undefined;
}

// ── SkillPackRegistry implementation ─────────────────────────────────────────

/** Construction options for {@link SkillPackRegistry}. */
export interface SkillPackRegistryOptions {
  /** Absolute path to the directory that contains the Skill Pack folders. */
  packsDir?: string;
  /** Filesystem implementation. Defaults to the real filesystem. */
  fs?: PackFsAdapter;
}

export class SkillPackRegistry {
  /** Filesystem implementation used for all pack reads and directory scans. */
  private readonly _fs: PackFsAdapter;

  /** Absolute path to the Skill Pack root directory. */
  private readonly _packsDir: string;

  /** Tracks active fs.watch handles so startHotDiscovery is idempotent. */
  private _watcher: PackWatcher | null = null;

  /** Tracks the interval handle for the fallback/serverless poller. */
  private _pollInterval: ReturnType<typeof setInterval> | null = null;

  constructor(options: SkillPackRegistryOptions = {}) {
    this._fs = options.fs ?? nodeFsAdapter;
    this._packsDir = options.packsDir ?? resolveSkillPacksDir(this._fs, process.cwd());
  }

  /** Absolute path of the Skill Pack root directory this registry reads from. */
  get packsDir(): string {
    return this._packsDir;
  }

  // ── validateVersion ────────────────────────────────────────────────────────

  /**
   * Validates a SkillPackManifest against:
   *   1. All required fields present and non-empty.
   *   2. `apiVersion` equals SUPPORTED_API_VERSION ("2.3").
   *   3. `autonomyLevel` is one of L0/L1/L2/L3.
   *   4. `capabilities` and `requiredTools` are arrays.
   *   5. `locale` array contains only "ar" and/or "en".
   *
   * Requirement 1.4
   */
  validateVersion(manifest: SkillPackManifest): ValidationResult {
    const errors: string[] = [];

    // 1. Required fields
    for (const field of REQUIRED_MANIFEST_FIELDS) {
      const value = manifest[field];
      if (value === undefined || value === null || value === "") {
        errors.push(`Missing required field: "${field}"`);
      }
    }

    // 2. API version compatibility
    if (manifest.apiVersion && manifest.apiVersion !== SUPPORTED_API_VERSION) {
      errors.push(
        `Unsupported apiVersion "${manifest.apiVersion}". ` +
          `Expected "${SUPPORTED_API_VERSION}".`
      );
    }

    // 3. Autonomy level validity
    if (manifest.autonomyLevel && !VALID_AUTONOMY_LEVELS.has(manifest.autonomyLevel)) {
      errors.push(
        `Invalid autonomyLevel "${manifest.autonomyLevel}". ` +
          `Must be one of: L0, L1, L2, L3.`
      );
    }

    // 4. Array fields
    if (!Array.isArray(manifest.capabilities)) {
      errors.push(`"capabilities" must be an array.`);
    }
    if (!Array.isArray(manifest.requiredTools)) {
      errors.push(`"requiredTools" must be an array.`);
    }

    // 5. Locale array validity
    if (Array.isArray(manifest.locale)) {
      const invalidLocales = manifest.locale.filter((l) => l !== "ar" && l !== "en");
      if (invalidLocales.length > 0) {
        errors.push(
          `Invalid locale(s): ${invalidLocales.map((l) => `"${l}"`).join(", ")}. ` +
            `Allowed values: "ar", "en".`
        );
      }
      if (manifest.locale.length === 0) {
        errors.push(`"locale" array must contain at least one value.`);
      }
    }

    // 6. ID must be kebab-case (non-empty string of lowercase letters, digits, hyphens)
    if (manifest.id && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(manifest.id)) {
      errors.push(
        `"id" must be kebab-case (lowercase letters, digits, hyphens only). ` +
          `Got: "${manifest.id}".`
      );
    }

    if (manifest.integrity !== undefined && !/^[a-f0-9]{64}$/.test(manifest.integrity)) {
      errors.push('"integrity" must be a 64-character lowercase SHA-256 hex digest.');
    }

    return { valid: errors.length === 0, errors };
  }

  // ── register ───────────────────────────────────────────────────────────────

  /**
   * Reads, validates, and registers a Skill Pack from its manifest.json path.
   *
   * Steps:
   *   1. Read and parse the manifest JSON.
   *   2. Run validateVersion() — reject on any validation error.
   *   3. Check for duplicate ID in the skill_packs table.
   *   4. Upsert the Pack record into Supabase (upsert by primary key `id`).
   *
   * Requirement 1.4
   */
  async register(manifestPath: string): Promise<RegisterResult> {
    // Step 1: Read and parse
    let manifest: SkillPackManifest;
    try {
      const raw = this._fs.readFileSync(manifestPath, "utf-8");
      manifest = JSON.parse(raw) as SkillPackManifest;
    } catch (err) {
      return {
        success: false,
        error: {
          code: "INVALID_MANIFEST",
          message: `Failed to read or parse manifest at "${manifestPath}".`,
          details: err instanceof Error ? err.message : String(err),
        },
      };
    }

    // Step 2: Validate
    const { valid, errors } = this.validateVersion(manifest);
    if (!valid) {
      // Distinguish version mismatch from other field errors for clearer error codes
      const hasVersionMismatch = errors.some((e) => e.includes("apiVersion"));
      const hasMissingField = errors.some((e) => e.includes("Missing required field"));

      return {
        success: false,
        error: {
          code: hasVersionMismatch
            ? "VERSION_MISMATCH"
            : hasMissingField
              ? "MISSING_REQUIRED_FIELD"
              : "INVALID_MANIFEST",
          message: errors.join("; "),
          details: errors,
        },
      };
    }

    // Step 3.5: SHA-256 integrity verification (Gap SEC-003)
    // When the manifest declares an `integrity` field, compute the SHA-256 hex
    // digest of `playbooks/main.md` and compare. A mismatch is a hard reject —
    // a tampered playbook must never reach the runtime.
    if (manifest.integrity) {
      const playbookPath = path.join(
        path.dirname(manifestPath),
        "playbooks",
        "main.md"
      );
      let playbookContent: string;
      try {
        playbookContent = this._fs.readFileSync(playbookPath, "utf-8");
      } catch (err) {
        return {
          success: false,
          error: {
            code: "INVALID_MANIFEST",
            message: `manifest.integrity is set but playbooks/main.md could not be read.`,
            details: err instanceof Error ? err.message : String(err),
          },
        };
      }
      const computedHash = createHash("sha256")
        .update(playbookContent, "utf8")
        .digest("hex");
      if (computedHash !== manifest.integrity) {
        return {
          success: false,
          error: {
            code: "INVALID_MANIFEST",
            message:
              `Integrity check failed for pack "${manifest.id}". ` +
              `Expected ${manifest.integrity} but computed ${computedHash}.`,
            details: { expected: manifest.integrity, computed: computedHash },
          },
        };
      }
    }

    const client = createServiceRoleClient();

    // Step 3: Duplicate ID check
    const { data: existing, error: lookupError } = await client
      .from("skill_packs")
      .select("id")
      .eq("id", manifest.id)
      .maybeSingle();

    if (lookupError) {
      return {
        success: false,
        error: {
          code: "INVALID_MANIFEST",
          message: `Database error while checking for duplicate Pack ID.`,
          details: lookupError.message,
        },
      };
    }

    if (existing) {
      return {
        success: false,
        error: {
          code: "DUPLICATE_ID",
          message: `A Skill Pack with ID "${manifest.id}" is already registered.`,
          details: { existingId: manifest.id },
        },
      };
    }

    // Step 4: Insert into skill_packs
    const { error: insertError } = await client.from("skill_packs").insert({
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      api_version: manifest.apiVersion,
      description: manifest.description,
      capabilities: manifest.capabilities,
      required_tools: manifest.requiredTools,
      default_autonomy_level: manifest.autonomyLevel,
      supported_locales: manifest.locale,
      manifest_path: manifestPath,
      status: "active",
    });

    if (insertError) {
      return {
        success: false,
        error: {
          code: "INVALID_MANIFEST",
          message: `Failed to insert Skill Pack into registry.`,
          details: insertError.message,
        },
      };
    }

    console.log(`[SkillPackRegistry] Registered pack: ${manifest.id} (v${manifest.version})`);

    return { success: true, packId: manifest.id };
  }

  // ── loadPlaybook ───────────────────────────────────────────────────────────

  /**
   * Loads the main playbook for the given Pack ID.
   *
   * Isolation guarantee: only `packages/skill-packs/{packId}/playbooks/main.md`
   * is read — no other Pack's content is loaded. The packId is validated to be
   * a safe kebab-case identifier before being used in path construction to
   * prevent path traversal attacks.
   *
   * Requirement 1.3
   */
  async loadPlaybook(packId: string): Promise<string> {
    // Validate packId is safe (kebab-case, no path traversal characters)
    if (!packId || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(packId)) {
      throw new Error(
        `Invalid Pack ID "${packId}". Must be kebab-case (e.g. "validation-copilot").`
      );
    }

    const playbookPath = path.join(this._packsDir, packId, "playbooks", "main.md");

    try {
      return this._fs.readFileSync(playbookPath, "utf-8");
    } catch (err) {
      throw new Error(
        `Playbook not found for pack "${packId}" at "${playbookPath}". ` +
          `Original error: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  // ── listForWorkspace ───────────────────────────────────────────────────────

  /**
   * Returns all Skill Packs that are both globally active AND enabled for the
   * given workspace via workspace_pack_settings.
   *
   * A Pack with no row in workspace_pack_settings defaults to disabled — only
   * explicitly enabled rows (enabled = true) are returned.
   *
   * Requirement 1.6
   */
  async listForWorkspace(workspaceId: string): Promise<PackSummary[]> {
    if (!workspaceId) {
      throw new Error("workspaceId must be a non-empty string.");
    }

    const client = createServiceRoleClient();

    // Join skill_packs with workspace_pack_settings for this workspace.
    // We fetch all active packs and whether they are enabled for this workspace.
    const { data, error } = await client
      .from("workspace_pack_settings")
      .select(
        `
        enabled,
        skill_packs!inner (
          id,
          name,
          version,
          status,
          capabilities,
          default_autonomy_level
        )
      `
      )
      .eq("workspace_id", workspaceId)
      .eq("enabled", true)
      .eq("skill_packs.status", "active");

    if (error) {
      throw new Error(
        `Failed to list packs for workspace "${workspaceId}": ${error.message}`
      );
    }

    if (!data) return [];

    return data.map((row) => {
      // Type narrowing: skill_packs is the joined table. PostgREST returns a
      // single object for a many-to-one embed, but the generated types model it
      // as an array — accept either shape.
      const joined = row.skill_packs as unknown;
      const pack = (Array.isArray(joined) ? joined[0] : joined) as {
        id: string;
        name: string;
        version: string;
        status: string;
        capabilities: string[];
        default_autonomy_level: string;
      };

      return {
        id: pack.id,
        name: pack.name,
        version: pack.version,
        status: pack.status as PackSummary["status"],
        capabilities: Array.isArray(pack.capabilities) ? pack.capabilities : [],
        autonomyLevel: pack.default_autonomy_level as PackSummary["autonomyLevel"],
        enabled: row.enabled,
      };
    });
  }

  // ── listInstalledPacks ─────────────────────────────────────────────────────

  /**
   * Returns every globally active Skill Pack in the Registry — the ones a
   * workspace COULD install, whether or not it has enabled them.
   *
   * Used by HERMAS to answer a request that no enabled Pack can handle: the
   * user is told what is available to install, not just that nothing matched
   * (Req 2.11).
   */
  async listInstalledPacks(): Promise<PackSummary[]> {
    const client = createServiceRoleClient();

    const { data, error } = await client
      .from("skill_packs")
      .select(
        "id, name, version, status, capabilities, default_autonomy_level"
      )
      .eq("status", "active");

    if (error) {
      throw new Error(
        `Failed to list installed skill packs: ${error.message}`
      );
    }

    if (!data) return [];

    return (data as Array<{
      id: string;
      name: string;
      version: string;
      status: string;
      capabilities: string[];
      default_autonomy_level: string;
    }>).map((pack) => ({
      id: pack.id,
      name: pack.name,
      version: pack.version,
      status: pack.status as PackSummary["status"],
      capabilities: Array.isArray(pack.capabilities) ? pack.capabilities : [],
      autonomyLevel: pack.default_autonomy_level as PackSummary["autonomyLevel"],
      enabled: false,
    }));
  }

  // ── startHotDiscovery ──────────────────────────────────────────────────────

  /**
   * Starts background hot-discovery of new Skill Packs.
   *
   * Node.js environments (local dev + build servers):
   *   - Watches `packages/skill-packs/` with fs.watch() for new subdirectory
   *     additions, immediately registering any discovered manifest.json.
   *   - Starts a 30-second interval as a fallback (handles fs.watch gaps,
   *     mounted volumes, copy-on-write filesystems).
   *
   * Vercel serverless environments:
   *   - Filesystem is read-only and stateless across invocations.
   *   - Uses a 30-second interval to poll the `skill_packs` Supabase table
   *     for any packs with status = 'active' that are not yet in the
   *     in-memory registry cache. (In practice, registration always goes
   *     through the DB in this mode.)
   *
   * This method is idempotent — calling it multiple times only registers one
   * watcher/interval.
   *
   * Requirements 1.1, 1.2
   */
  startHotDiscovery(): void {
    if (isVercelServerless()) {
      this._startServerlessPoll();
    } else {
      this._startNodeDiscovery();
    }
  }

  // ── Private: Node.js hot-discovery ────────────────────────────────────────

  private _startNodeDiscovery(): void {
    // Prevent duplicate watchers
    if (this._watcher !== null || this._pollInterval !== null) return;

    // Ensure the directory exists before watching
    if (!this._fs.existsSync(this._packsDir)) {
      console.warn(
        `[SkillPackRegistry] Skill packs directory not found: "${this._packsDir}". ` +
          `Hot-discovery will retry via interval fallback.`
      );
    } else {
      try {
        this._watcher = this._fs.watch(
          this._packsDir,
          { recursive: false },
          (_event, filename) => {
            if (!filename) return;
            // Only react to new subdirectory additions that contain a manifest
            const candidatePath = path.join(this._packsDir, filename, "manifest.json");
            if (this._fs.existsSync(candidatePath)) {
              console.log(
                `[SkillPackRegistry] fs.watch detected new pack candidate: "${filename}"`
              );
              this.register(candidatePath).catch((err) => {
                console.error(
                  `[SkillPackRegistry] Failed to register pack from fs.watch event: ${err}`
                );
              });
            }
          }
        );

        this._watcher.on("error", (err) => {
          console.error(`[SkillPackRegistry] fs.watch error: ${err.message}. Continuing with interval fallback.`);
          this._watcher = null;
        });
      } catch (err) {
        console.error(
          `[SkillPackRegistry] Failed to start fs.watch: ${err}. Falling back to interval only.`
        );
      }
    }

    // 30-second interval fallback — always active regardless of fs.watch status
    this._pollInterval = setInterval(() => {
      this._scanAndRegisterNew().catch((err) => {
        console.error(`[SkillPackRegistry] Interval scan error: ${err}`);
      });
    }, DISCOVERY_INTERVAL_MS);

    // Run an immediate first scan
    this._scanAndRegisterNew().catch((err) => {
      console.error(`[SkillPackRegistry] Initial scan error: ${err}`);
    });

    console.log(
      `[SkillPackRegistry] Hot-discovery started (Node.js mode, dir: "${this._packsDir}")`
    );
  }

  /**
   * Scans the skill-packs directory and attempts to register any manifest.json
   * files for packs that are not yet in the Supabase registry.
   */
  private async _scanAndRegisterNew(): Promise<void> {
    if (!this._fs.existsSync(this._packsDir)) return;

    let entries: nodeFs.Dirent[];
    try {
      entries = this._fs.readdirSync(this._packsDir, { withFileTypes: true });
    } catch (err) {
      console.error(`[SkillPackRegistry] Failed to read skill-packs dir: ${err}`);
      return;
    }

    const client = createServiceRoleClient();

    // Fetch all registered pack IDs in one query
    const { data: registeredPacks } = await client.from("skill_packs").select("id");
    const registeredIds = new Set((registeredPacks ?? []).map((p: { id: string }) => p.id));

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;

      const packId = entry.name;
      if (registeredIds.has(packId)) continue; // already registered

      const manifestPath = path.join(this._packsDir, packId, "manifest.json");
      if (!this._fs.existsSync(manifestPath)) continue;

      console.log(`[SkillPackRegistry] Discovered new pack: "${packId}", registering…`);
      const result = await this.register(manifestPath);
      if (!result.success) {
        console.error(
          `[SkillPackRegistry] Failed to register pack "${packId}": ` +
            `[${result.error?.code}] ${result.error?.message}`
        );
      }
    }
  }

  // ── Private: Vercel serverless poll ───────────────────────────────────────

  /**
   * In Vercel serverless mode, the canonical Pack source of truth is the
   * `skill_packs` Supabase table (populated via CI/CD or migration). This
   * poller logs the current active-pack count every 30 seconds so health
   * monitoring can observe it. New packs are registered externally (migration
   * or seed script) rather than via filesystem scanning.
   */
  private _startServerlessPoll(): void {
    if (this._pollInterval !== null) return;

    this._pollInterval = setInterval(() => {
      this._pollSupabasePacks().catch((err) => {
        console.error(`[SkillPackRegistry] Supabase poll error: ${err}`);
      });
    }, DISCOVERY_INTERVAL_MS);

    // Run once immediately
    this._pollSupabasePacks().catch((err) => {
      console.error(`[SkillPackRegistry] Initial Supabase poll error: ${err}`);
    });

    console.log(`[SkillPackRegistry] Hot-discovery started (Vercel serverless mode, polling Supabase every ${DISCOVERY_INTERVAL_MS / 1000}s)`);
  }

  private async _pollSupabasePacks(): Promise<void> {
    const client = createServiceRoleClient();
    const { data, error } = await client
      .from("skill_packs")
      .select("id, name, status")
      .eq("status", "active");

    if (error) {
      console.error(`[SkillPackRegistry] Supabase poll failed: ${error.message}`);
      return;
    }

    const activePacks = data ?? [];
    console.log(
      `[SkillPackRegistry] Active packs in registry: ${activePacks.length} ` +
        `(${activePacks.map((p: { id: string }) => p.id).join(", ")})`
    );
  }

  // ── Cleanup ───────────────────────────────────────────────────────────────

  /**
   * Stops all watchers and intervals. Call this during graceful shutdown.
   */
  stopDiscovery(): void {
    if (this._watcher) {
      this._watcher.close();
      this._watcher = null;
    }
    if (this._pollInterval) {
      clearInterval(this._pollInterval);
      this._pollInterval = null;
    }
    console.log(`[SkillPackRegistry] Discovery stopped.`);
  }
}

// ── Singleton export ──────────────────────────────────────────────────────────

/**
 * Module-level singleton registry instance.
 * Import and call `skillPackRegistry.startHotDiscovery()` once at app startup.
 */
export const skillPackRegistry = new SkillPackRegistry();
