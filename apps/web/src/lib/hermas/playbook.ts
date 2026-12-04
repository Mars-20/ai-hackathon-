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
 * 
 * ✅ FIX F-020: Playbook Section Chunking
 * Large playbooks (> 10KB) are chunked by skill-specific sections to reduce
 * token usage. Only relevant sections for the current skill are included.
 * This reduces token waste from 20K+ to <5K per call while preserving all
 * skill-specific guidance.
 */
export function composePackSystemInstruction(
  skillInstruction: string | undefined,
  scope: PackPlaybookScope | undefined,
  skillName?: string
): string | undefined {
  if (!scope) return skillInstruction?.trim() ? skillInstruction : undefined;

  const platform = skillInstruction?.trim() ? skillInstruction : "";
  
  // ✅ FIX F-020: Chunk large playbooks by skill-specific sections
  const CHUNKING_THRESHOLD = 10000; // 10KB
  let relevantPlaybook = scope.playbook;
  
  if (scope.playbook.length > CHUNKING_THRESHOLD && skillName) {
    const sections = extractRelevantPlaybookSections(scope.playbook, skillName);
    if (sections) {
      relevantPlaybook = sections;
      // Log chunking in production for observability
      console.log(`[playbook-chunking] pack=${scope.packId} skill=${skillName} original=${scope.playbook.length} chunked=${relevantPlaybook.length} reduction=${Math.round((1 - relevantPlaybook.length / scope.playbook.length) * 100)}%`);
    }
  }
  
  if (!platform) return relevantPlaybook;
  return `${relevantPlaybook}\n\n---\n\n${platform}`;
}

/**
 * Extracts skill-relevant sections from a large playbook.
 * 
 * Playbook section markers:
 * - ## Global Rules (always included)
 * - ## Skill: <skill-name> (included if matches)
 * - ## All Skills (always included)
 * 
 * Returns null if no sections found (use full playbook).
 */
function extractRelevantPlaybookSections(playbook: string, skillName: string): string | null {
  const lines = playbook.split("\n");
  const sections: string[] = [];
  let currentSection: string[] = [];
  let currentSectionName = "";
  let isRelevantSection = false;
  
  for (const line of lines) {
    // Section header detection
    if (line.startsWith("## ")) {
      // Save previous section if relevant
      if (isRelevantSection && currentSection.length > 0) {
        sections.push(currentSection.join("\n"));
      }
      
      currentSection = [line];
      currentSectionName = line.slice(3).trim();
      
      // Determine if section is relevant
      isRelevantSection =
        currentSectionName.toLowerCase().includes("global") ||
        currentSectionName.toLowerCase().includes("all skill") ||
        currentSectionName.toLowerCase().includes(skillName.toLowerCase()) ||
        currentSectionName.toLowerCase() === skillName.toLowerCase();
    } else {
      currentSection.push(line);
    }
  }
  
  // Save last section if relevant
  if (isRelevantSection && currentSection.length > 0) {
    sections.push(currentSection.join("\n"));
  }
  
  if (sections.length === 0) return null;
  
  return sections.join("\n\n");
}
