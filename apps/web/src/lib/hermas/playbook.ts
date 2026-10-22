// ── Pack playbook loading + per-request scope ─────────────────────────────────
// Spec: Professional AI Harness  |  Requirements: 1.3, 2.1
//
// The agent route runs one Skill Pack's playbook at a time. HERMAS decides
// WHICH pack; this module resolves the playbook file and carries it through the
// request as an ambient (per-request) value so the skill runners do not have
// to thread an extra parameter through every call site.
//
// Security: the caller-supplied string is NEVER used to build a filesystem
// path. It is only mined for a pack id, which must match PACK_ID_PATTERN
// (no dots, no separators). The file is then read from the resolved packs
// directory using that id, so a traversal attempt cannot escape it.

import { AsyncLocalStorage } from "node:async_hooks";
import * as nodeFsPromises from "node:fs/promises";
import * as path from "node:path";

import {
  nodeFsAdapter,
  resolveSkillPacksDir,
  PACK_ID_PATTERN,
} from "@/lib/registry/packs-dir";

/** A resolved pack playbook bound to the pack that owns it. */
export interface PackPlaybookScope {
  packId: string;
  playbook: string;
}

/** Path suffix every Skill Pack playbook must live under. */
const PLAYBOOK_SUFFIX = "playbooks/main.md";

const scopeStorage = new AsyncLocalStorage<PackPlaybookScope | undefined>();

/**
 * Extracts the Skill Pack id from a playbook path.
 *
 * Accepts either a bare pack id (`validation-copilot`) or a path whose
 * `skill-packs/<packId>/playbooks/main.md` shape is recognisable. Returns
 * `null` for anything else — including a path that merely mentions a pack
 * directory but points at a different file.
 */
export function extractPackIdFromPlaybookPath(candidate: string): string | null {
  const trimmed = candidate.trim();
  if (!trimmed) return null;

  if (PACK_ID_PATTERN.test(trimmed)) return trimmed;

  const segments = trimmed.split(/[\\/]+/).filter((s) => s.length > 0);
  const markerIndex = segments.lastIndexOf("skill-packs");
  if (markerIndex === -1) return null;

  const packId = segments[markerIndex + 1];
  if (!packId || !PACK_ID_PATTERN.test(packId)) return null;

  const remainder = segments.slice(markerIndex + 2).join("/");
  if (remainder !== PLAYBOOK_SUFFIX) return null;

  return packId;
}

/**
 * Resolves a caller-supplied playbook reference into a loadable pack playbook.
 *
 * Returns `null` — never throws — when the reference is missing, malformed,
 * names an unknown pack, or names a file that is not the pack's main playbook.
 */
export async function resolvePackPlaybookScope(
  packPlaybookPath: unknown
): Promise<PackPlaybookScope | null> {
  if (typeof packPlaybookPath !== "string") return null;

  const packId = extractPackIdFromPlaybookPath(packPlaybookPath);
  if (!packId) return null;

  try {
    const packsDir = resolveSkillPacksDir(nodeFsAdapter, process.cwd());
    const playbookFile = path.join(packsDir, packId, "playbooks", "main.md");
    const playbook = await nodeFsPromises.readFile(playbookFile, "utf-8");
    if (!playbook.trim()) return null;
    return { packId, playbook };
  } catch {
    return null;
  }
}

/**
 * Runs `fn` with `scope` bound as the active pack playbook.
 *
 * The binding is per asynchronous context, so two concurrent requests can
 * never observe each other's playbook. A `null` scope MASKS any enclosing
 * scope: it means "no pack playbook is bound here", not "inherit the outer
 * one".
 */
export function runWithPackPlaybookScope<T>(
  scope: PackPlaybookScope | null,
  fn: () => T
): T {
  return scopeStorage.run(scope ?? undefined, fn);
}

/** The pack playbook bound to the current asynchronous context, if any. */
export function getActivePackPlaybookScope(): PackPlaybookScope | undefined {
  return scopeStorage.getStore();
}

/**
 * Composes the system instruction for a skill call.
 *
 * The pack playbook is the Pack's operating contract and therefore leads. The
 * platform's response-format contract ("Respond ONLY with valid JSON") is a
 * platform invariant the response parsers depend on, so it is appended and can
 * never be dropped by a pack.
 */
export function composePackSystemInstruction(
  skillInstruction: string | undefined,
  scope: PackPlaybookScope | undefined
): string | undefined {
  if (!scope) return skillInstruction?.trim() ? skillInstruction : undefined;

  const platform = skillInstruction?.trim() ? skillInstruction : "";
  if (!platform) return scope.playbook;
  return `${scope.playbook}\n\n---\n\n${platform}`;
}
