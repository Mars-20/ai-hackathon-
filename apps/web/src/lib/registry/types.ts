// ─────────────────────────────────────────────────────────────────────────────
// Skill Pack Registry — TypeScript Types & Interfaces
// Spec: Professional AI Harness  |  Requirements: 1.1, 1.4
// ─────────────────────────────────────────────────────────────────────────────

// ── Runtime API Version ───────────────────────────────────────────────────────

/**
 * The current supported Runtime API version.
 * Manifests declaring a different apiVersion will be rejected by the Registry.
 * Requirement 1.4
 */
export const SUPPORTED_API_VERSION = "2.3" as const;

// ── Pack Status ───────────────────────────────────────────────────────────────

/**
 * Possible lifecycle states of a registered Skill Pack.
 * Stored in the skill_packs.status column.
 * Requirement 1.6
 */
export const PACK_STATUS = {
  ACTIVE:     "active",
  DISABLED:   "disabled",
  DEPRECATED: "deprecated",
  ERROR:      "error",
} as const;

export type PackStatus = (typeof PACK_STATUS)[keyof typeof PACK_STATUS];

// ── Skill Pack Manifest ───────────────────────────────────────────────────────

/**
 * The Skill Pack Contract — the required structure of every manifest.json
 * that lives at packages/skill-packs/{pack-id}/manifest.json.
 *
 * All fields are mandatory; the Registry rejects any manifest that omits one.
 * Requirement 1.1
 */
export interface SkillPackManifest {
  /** Unique identifier, must be kebab-case (e.g. "validation-copilot"). */
  id: string;

  /** Human-readable display name. */
  name: string;

  /** Pack version in semver format, e.g. "1.0.0". */
  version: string;

  /**
   * Runtime API version this Pack was built against, e.g. "2.3".
   * Must equal SUPPORTED_API_VERSION or registration is rejected (Req 1.4).
   */
  apiVersion: string;

  /** One-sentence description of the Pack's purpose. */
  description: string;

  /**
   * Intent identifiers this Pack can handle — used by HERMAS to route
   * incoming user requests to the right Pack.
   */
  capabilities: string[];

  /**
   * Tool IDs that must be available in the Runtime before the Pack can run
   * (e.g. ["grounded_search", "stats", "save_artifact"]).
   */
  requiredTools: string[];

  /**
   * Maximum autonomy level this Pack operates at.
   * L0 = read-only, L1 = draft, L2 = internal reversible, L3 = external (requires approval).
   */
  autonomyLevel: "L0" | "L1" | "L2" | "L3";

  /** Supported UI/output locales. */
  locale: ("ar" | "en")[];

  /** Pack author name or team identifier. */
  author: string;

  /**
   * Optional SHA-256 hex digest of the pack's playbook file content.
   *
   * When present, the registry verifies the computed digest of
   * `playbooks/main.md` against this value at registration time and rejects
   * the pack if they differ (Sec Gap SEC-003). Absent → no verification.
   *
   * Format: 64 lowercase hex characters, e.g.
   * "a3f1...c8d9" (full SHA-256 of playbooks/main.md, UTF-8, no BOM).
   */
  integrity?: string;
}

// ── Register Result ───────────────────────────────────────────────────────────

/**
 * Result returned by SkillPackRegistry.register() after attempting to
 * register a Pack from its manifest.json.
 * Requirement 1.4
 */
export interface RegisterResult {
  /** Whether the Pack was successfully registered. */
  success: boolean;

  /**
   * The Pack's ID on success — mirrors SkillPackManifest.id.
   * Undefined when success is false.
   */
  packId?: string;

  /**
   * Structured error information on failure.
   * Undefined when success is true.
   */
  error?: {
    /**
     * Machine-readable error code.
     * - VERSION_MISMATCH: manifest.apiVersion !== SUPPORTED_API_VERSION
     * - INVALID_MANIFEST: malformed or unparseable manifest JSON
     * - MISSING_REQUIRED_FIELD: one or more mandatory fields are absent
     * - DUPLICATE_ID: a Pack with the same ID is already registered
     */
    code:
      | "VERSION_MISMATCH"
      | "INVALID_MANIFEST"
      | "MISSING_REQUIRED_FIELD"
      | "DUPLICATE_ID";

    /** Human-readable description of what went wrong. */
    message: string;

    /** Additional diagnostic data (field name, expected value, etc.). */
    details: unknown;
  };
}

// ── Pack Summary ──────────────────────────────────────────────────────────────

/**
 * Lightweight summary of a registered Pack, returned by
 * SkillPackRegistry.listForWorkspace().
 *
 * Does not include the full manifest or playbook contents.
 * Requirement 1.6
 */
export interface PackSummary {
  /** Unique kebab-case Pack identifier. */
  id: string;

  /** Human-readable display name. */
  name: string;

  /** Semver version string. */
  version: string;

  /** Current lifecycle status of the Pack. */
  status: PackStatus;

  /** Intent identifiers this Pack handles. */
  capabilities: string[];

  /** Maximum autonomy level for this Pack. */
  autonomyLevel: "L0" | "L1" | "L2" | "L3";

  /**
   * Whether this Pack is enabled for the queried Workspace.
   * A Pack can exist in the global Registry (status: "active") but still
   * be disabled at the Workspace level.
   */
  enabled: boolean;
}

// ── Validation Result ─────────────────────────────────────────────────────────

/**
 * Result of validating a SkillPackManifest against the Pack Contract
 * and the current runtime constraints (e.g. version check).
 *
 * Returned by SkillPackRegistry.validateVersion() and used internally
 * during registration.
 * Requirement 1.4
 */
export interface ValidationResult {
  /** True if the manifest passed all validation checks. */
  valid: boolean;

  /**
   * Human-readable error messages describing every validation failure.
   * Empty array when valid is true.
   */
  errors: string[];
}
