// ── Skill Pack directory resolution (server-only-free) ─────────────────────────
// Spec: Professional AI Harness  |  Requirements: 1.1, 1.3
//
// This module deliberately has NO `server-only` import and NO Supabase
// dependency: the agent route loads a pack playbook from disk, and importing
// the registry (which pulls `@/lib/supabase/server`) into the route's static
// graph would break the route's unit tests.

import * as nodeFs from "node:fs";
import * as path from "node:path";

/** Minimal watcher surface used by hot-discovery. */
export interface PackWatcher {
  on(event: string, listener: (err: Error) => void): unknown;
  close(): void;
}

/**
 * The subset of `node:fs` the registry depends on.
 *
 * Injecting it keeps the registry unit-testable without monkey-patching the
 * `node:fs` ESM namespace (which is not configurable) and lets a test point the
 * registry at a throwaway directory.
 */
export interface PackFsAdapter {
  existsSync(target: string): boolean;
  readFileSync(target: string, encoding: "utf-8"): string;
  readdirSync(target: string, options: { withFileTypes: true }): nodeFs.Dirent[];
  watch(
    target: string,
    options: { recursive: false },
    listener: (event: string, filename: string | null) => void
  ): PackWatcher;
}

/** The real filesystem, adapted to {@link PackFsAdapter}. */
export const nodeFsAdapter: PackFsAdapter = {
  existsSync: (target) => nodeFs.existsSync(target),
  readFileSync: (target, encoding) => nodeFs.readFileSync(target, encoding),
  readdirSync: (target, options) => nodeFs.readdirSync(target, options),
  watch: (target, options, listener) =>
    nodeFs.watch(target, options, (event, filename) => {
      listener(event, typeof filename === "string" ? filename : null);
    }) as unknown as PackWatcher,
};

/** Maximum number of parent directories searched for the monorepo root. */
export const MAX_ROOT_SEARCH_DEPTH = 10;

/**
 * Locates `packages/skill-packs` by walking up from `startDir`.
 *
 * The web app runs with `process.cwd()` pointing at `apps/web`, so a
 * cwd-relative lookup would resolve to a non-existent `apps/web/packages/...`.
 * Walking up finds the real monorepo root regardless of where the process was
 * started from.
 */
export function resolveSkillPacksDir(
  fsAdapter: PackFsAdapter,
  startDir: string = process.cwd()
): string {
  let dir = path.resolve(/*turbopackIgnore: true*/ startDir);

  for (let depth = 0; depth <= MAX_ROOT_SEARCH_DEPTH; depth++) {
    const candidate = path.join(dir, "packages", "skill-packs");
    if (fsAdapter.existsSync(candidate)) return candidate;

    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  // Not found yet — fall back to the cwd-relative path so the error message
  // and any later creation point stay predictable.
  return path.join(path.resolve(/*turbopackIgnore: true*/ startDir), "packages", "skill-packs");
}

/**
 * Canonical Skill Pack id shape.
 *
 * The id is the ONLY path segment a caller may influence when addressing a
 * pack, so this pattern doubles as a traversal guard: it admits no dots, no
 * slashes and no separators of any kind.
 */
export const PACK_ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
