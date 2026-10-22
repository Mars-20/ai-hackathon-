import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, test, vi } from "vitest";

import {
  AUDIT_ACTION_TYPES,
  AuditWriter,
  type AuditRecord,
  type AuditTrailStore,
} from "@/lib/workspace/audit-writer";
import {
  WorkspaceManager,
  type PermissionCache,
  type SessionCanceller,
  type SessionRevoker,
} from "@/lib/workspace/workspace-manager";

const WORKSPACE_LIB_DIR = path.resolve(process.cwd(), "src", "lib", "workspace");

function readWorkspaceSource(fileName: string): string {
  return fs.readFileSync(path.join(WORKSPACE_LIB_DIR, fileName), "utf8");
}

function listWorkspaceSources(): string[] {
  return fs
    .readdirSync(WORKSPACE_LIB_DIR)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => readWorkspaceSource(name));
}

class MemoryAuditStore implements AuditTrailStore {
  readonly rows: AuditRecord[] = [];

  async insert(record: AuditRecord): Promise<{ id: string }> {
    this.rows.push(record);
    return { id: record.id };
  }

  async list(query: {
    workspaceId: string;
    actorId?: string;
    actionType?: string;
    from?: Date;
    to?: Date;
  }): Promise<AuditRecord[]> {
    return this.rows.filter(
      (row) => row.workspaceId === query.workspaceId,
    );
  }
}

// ── Checkpoint 1 - the permission check stays under 100 ms ────────────────────

describe("HERMAS checkpoint - the workspace permission check", () => {
  test("the check answers in under 100 ms with and without the cache", async () => {
    const manager = new WorkspaceManager({
      roleResolver: { async resolveRole() { return "owner"; } },
    });

    const uncachedStart = performance.now();
    expect(
      await manager.checkPermission("user-1", "ws-1", "packs:enable"),
    ).toBe(true);
    const uncachedMs = performance.now() - uncachedStart;
    expect(uncachedMs).toBeLessThan(100);

    const cached: PermissionCache = {
      async get() { return "owner"; },
      async set() { return undefined; },
      async del() { return undefined; },
    };
    const cachedManager = new WorkspaceManager({
      roleResolver: { async resolveRole() { return "owner"; } },
      cache: cached,
    });

    const cachedStart = performance.now();
    expect(
      await cachedManager.checkPermission("user-1", "ws-1", "packs:enable"),
    ).toBe(true);
    const cachedMs = performance.now() - cachedStart;
    expect(cachedMs).toBeLessThan(100);
  });
});

// ── Checkpoint 2 - the session revocation finishes inside 60 seconds ──────────

describe("HERMAS checkpoint - the session revocation", () => {
  test("the revocation resolves and is written to the audit trail", async () => {
    vi.useFakeTimers();
    try {
      const store = new MemoryAuditStore();
      const writer = new AuditWriter({ store });
      let revoked = 0;
      const revoker: SessionRevoker = {
        async revokeSessions() {
          await new Promise((resolve) => setTimeout(resolve, 30_000));
          revoked = 2;
          return revoked;
        },
      };
      const canceller: SessionCanceller = {
        async cancelRunningSessions() {
          await new Promise((resolve) => setTimeout(resolve, 1_000));
          return 1;
        },
      };

      const manager = new WorkspaceManager({
        roleResolver: { async resolveRole() { return "member"; } },
        sessionRevoker: revoker,
        sessionCanceller: canceller,
        audit: writer,
      });

      const startedAt = Date.now();
      const promise = manager.revokeUserSessions("user-1", "ws-1");

      // 59 seconds later the revocation still has to be on its way.
      await vi.advanceTimersByTimeAsync(59_000);
      await promise;
      const elapsed = Date.now() - startedAt;

      expect(elapsed).toBeLessThanOrEqual(60_000);
      expect(revoked).toBe(2);
      expect(store.rows).toHaveLength(1);
      expect(store.rows[0].actionType).toBe(AUDIT_ACTION_TYPES.SESSION_REVOKED);
      expect(store.rows[0].actorId).toBe("user-1");
      expect(store.rows[0].payload).toMatchObject({
        revokedSessions: 2,
        cancelledSessions: 1,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  test("the production revoker uses the Auth Admin API with a global scope", () => {
    const source = readWorkspaceSource("workspace-server.ts");
    expect(source).toContain("auth.admin.signOut");
    expect(source).toContain('"global"');
  });
});

// ── Checkpoint 3 - the audit trail is append-only ─────────────────────────────

describe("HERMAS checkpoint - the audit trail is append-only", () => {
  test("the store port only inserts and lists", () => {
    const source = readWorkspaceSource("audit-writer.ts");
    const start = source.indexOf("export interface AuditTrailStore");
    expect(start).toBeGreaterThan(-1);
    const end = source.indexOf("\n}", start);
    const body = source.slice(start, end + 2);
    expect(body).toContain("insert(");
    expect(body).toContain("list(");
    expect(body).not.toContain("update(");
    expect(body).not.toContain("delete(");
    expect(body).not.toContain("upsert(");
  });

  test("no workspace module updates or deletes an audit trail row", () => {
    const mutationPatterns = [
      /\.from\(\s*["']audit_trail["']\s*\)\s*\.\s*(update|delete|upsert)\b/,
      /\.from\(\s*["']audit_trail["']\s*\)\s*\.\s*update\b/,
      /\b(update|delete|remove|purge|truncate)Audit\w*\s*\(/,
    ];
    for (const file of listWorkspaceSources()) {
      for (const pattern of mutationPatterns) {
        expect(file).not.toMatch(pattern);
      }
    }
  });

  test("the trail only grows: every written event stays readable", async () => {
    const store = new MemoryAuditStore();
    const writer = new AuditWriter({ store });
    for (let index = 0; index < 5; index += 1) {
      await writer.writeAuditEvent({
        workspaceId: "ws-1",
        actorId: "user-1",
        actionType: AUDIT_ACTION_TYPES.ENTITY_CREATED,
        entityId: `entity-${index}`,
      });
    }
    const rows = await writer.queryAuditTrail("ws-1", {});
    expect(rows).toHaveLength(5);
    expect(new Set(rows.map((row) => row.entityId)).size).toBe(5);
  });
});
